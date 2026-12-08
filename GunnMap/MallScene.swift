import RealityKit
import SwiftUI
import UIKit
import simd

struct MallScene: UIViewRepresentable {
    let session: NavigationSession
    let directory: CampusDirectory
    let assets: URL
    let movement: SIMD2<Float>
    let paused: Bool
    let select: (CampusPlace) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(session: session, select: select) }

    func makeUIView(context: Context) -> ARView {
        let view = ARView(frame: .zero, cameraMode: .nonAR, automaticallyConfigureSession: false)
        view.environment.background = .color(UIColor(red: 0.78, green: 0.87, blue: 0.92, alpha: 1))
        context.coordinator.mount(view, directory: directory, assets: assets)
        return view
    }

    func updateUIView(_ view: ARView, context: Context) {
        context.coordinator.movement = paused ? .zero : movement
        context.coordinator.paused = paused
    }

    static func dismantleUIView(_ view: ARView, coordinator: Coordinator) {
        coordinator.displayLink?.invalidate()
    }

    @MainActor
    final class Coordinator: NSObject {
        private let session: NavigationSession
        private let select: (CampusPlace) -> Void
        private var directory: CampusDirectory?
        private weak var view: ARView?
        private let camera = PerspectiveCamera()
        private let arrows = Entity()
        private var renderedRoute: [MallLayout.Cell] = []
        private var pitch: Float = -0.09
        private var lastFrame: CFTimeInterval = 0
        var movement: SIMD2<Float> = .zero
        var paused = false
        var displayLink: CADisplayLink?

        init(session: NavigationSession, select: @escaping (CampusPlace) -> Void) {
            self.session = session
            self.select = select
        }

        func mount(_ view: ARView, directory: CampusDirectory, assets: URL) {
            self.view = view
            self.directory = directory
            let root = AnchorEntity(world: .zero)
            root.addChild(MallGeometry(layout: session.layout, directory: directory, assets: assets).make())
            root.addChild(camera)
            root.addChild(arrows)
            view.scene.addAnchor(root)
            view.isAccessibilityElement = true
            view.accessibilityLabel = "First-person mall view"
            view.accessibilityCustomActions = [
                lookAction("Look left", yaw: -.pi / 4),
                lookAction("Look right", yaw: .pi / 4),
                lookAction("Look up", pitch: 0.35),
                lookAction("Look down", pitch: -0.35)
            ]

            let pan = UIPanGestureRecognizer(target: self, action: #selector(look(_:)))
            pan.maximumNumberOfTouches = 1
            view.addGestureRecognizer(pan)
            let tap = UITapGestureRecognizer(target: self, action: #selector(tapPlace(_:)))
            tap.require(toFail: pan)
            view.addGestureRecognizer(tap)

            updateCamera()
            let link = CADisplayLink(target: self, selector: #selector(tick(_:)))
            link.add(to: .main, forMode: .common)
            displayLink = link
        }

        @objc private func tick(_ link: CADisplayLink) {
            let dt = lastFrame == 0 ? link.targetTimestamp - link.timestamp : link.timestamp - lastFrame
            lastFrame = link.timestamp
            if !paused { session.walk(movement, seconds: Float(dt)) }
            updateCamera()
            updateArrows()
        }

        @objc private func look(_ gesture: UIPanGestureRecognizer) {
            guard !paused else { return }
            let delta = gesture.translation(in: view)
            gesture.setTranslation(.zero, in: view)
            rotate(yaw: Float(delta.x) * 0.006, pitch: -Float(delta.y) * 0.007)
        }

        private func lookAction(_ name: String, yaw: Float = 0, pitch: Float = 0) -> UIAccessibilityCustomAction {
            UIAccessibilityCustomAction(name: name) { [weak self] _ in
                guard let self, !paused else { return false }
                rotate(yaw: yaw, pitch: pitch)
                return true
            }
        }

        private func rotate(yaw: Float, pitch offset: Float) {
            session.turn(by: yaw)
            pitch = min(1.26, max(-1.26, pitch + offset))
            updateCamera()
        }

        @objc private func tapPlace(_ gesture: UITapGestureRecognizer) {
            guard !paused, let view, let hit = view.entity(at: gesture.location(in: view)),
                  hit.name.hasPrefix("store:"),
                  let place = directory?.place(id: String(hit.name.dropFirst("store:".count))) else { return }
            select(place)
        }

        private func updateCamera() {
            let pose = session.pose
            camera.position = SIMD3(pose.point.x, 1.63, pose.point.y)
            camera.orientation = simd_quatf(angle: -pose.yaw, axis: SIMD3(0, 1, 0))
                * simd_quatf(angle: pitch, axis: SIMD3(1, 0, 0))
        }

        private func updateArrows() {
            let path = session.phase == .guiding ? session.route : []
            guard renderedRoute != path else { return }
            renderedRoute = path
            arrows.children.removeAll()
            guard path.count > 1, let mesh = Self.arrowMesh else { return }
            let layout = session.layout
            let color = UnlitMaterial(color: UIColor(red: 0.03, green: 0.47, blue: 0.98, alpha: 1))
            let firstHeading = layout.heading(from: path[0], to: path[1])
            let start = layout.center(path[0])
            for index in 1..<path.count {
                guard layout.heading(from: path[index - 1], to: path[index]) == firstHeading else { break }
                let a = layout.center(path[index - 1])
                let b = index == path.count - 1 && layout.stores[path[index]] != nil
                    ? layout.doorway(between: path[index - 1], and: path[index]) : layout.center(path[index])
                let direction = simd_normalize(b - a)
                let length = simd_distance(a, b)
                for offset in stride(from: Float(0.8), to: length - 0.35, by: 1.1) {
                    addArrow(at: a + direction * offset, toward: direction, scale: 1, mesh: mesh, color: color)
                }
                if index + 1 < path.count,
                   layout.heading(from: path[index], to: path[index + 1]) != firstHeading {
                    let turn = simd_normalize(layout.center(path[index + 1]) - b)
                    addArrow(at: b, toward: turn, scale: 1.4, mesh: mesh, color: color)
                    break
                }
                if simd_distance(start, b) > 16 { break }
            }
        }

        private func addArrow(at point: SIMD2<Float>, toward direction: SIMD2<Float>, scale: Float,
                              mesh: MeshResource, color: UnlitMaterial) {
            let arrow = ModelEntity(mesh: mesh, materials: [color])
            arrow.position = SIMD3(point.x, 0.018, point.y)
            arrow.scale = SIMD3(repeating: scale)
            arrow.orientation = simd_quatf(angle: -atan2(direction.x, -direction.y), axis: SIMD3(0, 1, 0))
            arrows.addChild(arrow)
        }

        private static let arrowMesh: MeshResource? = {
            var descriptor = MeshDescriptor(name: "Floor arrow")
            descriptor.positions = MeshBuffers.Positions([
                SIMD3(-0.27, 0, 0.00), SIMD3(0, 0, -0.38), SIMD3(0.27, 0, 0.00),
                SIMD3(-0.09, 0, 0.00), SIMD3(0.09, 0, 0.00),
                SIMD3(-0.09, 0, 0.29), SIMD3(0.09, 0, 0.29)
            ])
            descriptor.primitives = .triangles([0, 2, 1, 3, 5, 4, 4, 5, 6])
            descriptor.normals = MeshBuffers.Normals(Array(repeating: SIMD3(0, 1, 0), count: 7))
            return try? MeshResource.generate(from: [descriptor])
        }()
    }
}

@MainActor
private struct MallGeometry {
    let layout: MallLayout
    let directory: CampusDirectory
    let assets: URL

    private let ceilingHeight: Float = 3.65
    private let ink = UIColor(red: 0.16, green: 0.22, blue: 0.26, alpha: 1)
    private let trim = UIColor(red: 0.70, green: 0.72, blue: 0.68, alpha: 1)
    private let wallColor = UIColor(red: 0.91, green: 0.89, blue: 0.83, alpha: 1)
    private let ceilingColor = UIColor(red: 0.91, green: 0.92, blue: 0.89, alpha: 1)

    func make() -> Entity {
        let root = Entity()
        let wood = texture("WoodFloor", tint: UIColor(red: 0.96, green: 0.90, blue: 0.79, alpha: 1))
        let plaster = texture("WhitePlaster", tint: wallColor)
        for cell in layout.cells {
            let p = layout.center(cell)
            let floor: UnlitMaterial
            if layout.stores[cell] != nil {
                floor = wood
            } else {
                let shade: CGFloat = (cell.x + cell.z).isMultiple(of: 2) ? 0.74 : 0.77
                floor = solid(UIColor(red: shade + 0.05, green: shade + 0.02, blue: shade - 0.03, alpha: 1))
            }
            box(SIMD3(p.x, -0.12, p.y), SIMD3(4.005, 0.24, 4.005), floor, in: root)
            box(SIMD3(p.x, ceilingHeight, p.y), SIMD3(4.012, 0.16, 4.012), solid(ceilingColor), in: root)
            box(SIMD3(p.x, ceilingHeight - 0.075, p.y), SIMD3(1.55, 0.025, 0.53), solid(.white), in: root)

            for side in MallLayout.Cell.directions.indices {
                let next = cell.neighbor(side)
                let delta = MallLayout.Cell.directions[side]
                let edge = p + SIMD2(Float(delta.x), Float(delta.z)) * (layout.cellSize / 2)
                if layout.isAtrium(next) {
                    balustrade(edge, side: side, in: root)
                } else if !layout.contains(next) {
                    wall(edge, side: side, material: plaster, in: root)
                } else if let store = layout.stores[next], layout.isRing(cell),
                          let place = directory.place(id: store) {
                    storefront(place, at: edge, side: side, material: plaster, in: root)
                }
            }
        }
        atrium(in: root)
        return root
    }

    private func texture(_ name: String, tint: UIColor) -> UnlitMaterial {
        var material = solid(tint)
        if let resource = try? TextureResource.load(contentsOf: assets.appendingPathComponent(name + ".jpg")) {
            material.color = .init(tint: tint, texture: .init(resource))
        }
        return material
    }

    private func solid(_ color: UIColor) -> UnlitMaterial {
        if #available(iOS 18, *) { return UnlitMaterial(color: color, applyPostProcessToneMap: false) }
        return UnlitMaterial(color: color)
    }

    @discardableResult
    private func box(_ p: SIMD3<Float>, _ size: SIMD3<Float>, _ material: UnlitMaterial, in parent: Entity) -> ModelEntity {
        let model = ModelEntity(mesh: .generateBox(size: size), materials: [material])
        model.position = p
        parent.addChild(model)
        return model
    }

    private func section(edge: SIMD2<Float>, side: Int, offset: Float = 0, y: Float,
                         span: Float, height: Float, depth: Float, material: UnlitMaterial, in root: Entity) -> ModelEntity {
        let runsEast = side.isMultiple(of: 2)
        return box(SIMD3(edge.x + (runsEast ? offset : 0), y, edge.y + (runsEast ? 0 : offset)),
                   runsEast ? SIMD3(span, height, depth) : SIMD3(depth, height, span), material, in: root)
    }

    private func wall(_ edge: SIMD2<Float>, side: Int, material: UnlitMaterial, in root: Entity) {
        _ = section(edge: edge, side: side, y: 1.82, span: 4.12, height: 3.65, depth: 0.12, material: material, in: root)
        _ = section(edge: edge, side: side, y: 0.075, span: 4.10, height: 0.15, depth: 0.154, material: solid(trim), in: root)
    }

    private func storefront(_ place: CampusPlace, at edge: SIMD2<Float>, side: Int,
                            material: UnlitMaterial, in root: Entity) {
        let direction = MallLayout.Cell.directions[side]
        let inward = SIMD2(Float(direction.x), Float(direction.z))
        let accents: [String: UIColor] = [
            "bookshop": UIColor(red: 0.19, green: 0.35, blue: 0.50, alpha: 1),
            "cafe": UIColor(red: 0.51, green: 0.29, blue: 0.19, alpha: 1),
            "market": UIColor(red: 0.20, green: 0.43, blue: 0.34, alpha: 1),
            "gallery": UIColor(red: 0.44, green: 0.31, blue: 0.50, alpha: 1),
            "sports": UIColor(red: 0.21, green: 0.43, blue: 0.51, alpha: 1)
        ]
        let accent = solid(accents[place.id] ?? ink)
        let wing = (layout.cellSize - layout.doorwayWidth) / 2
        let offset = (layout.doorwayWidth + wing) / 2
        for sign: Float in [-1, 1] {
            _ = section(edge: edge, side: side, offset: sign * offset, y: 1.18, span: wing + 0.08,
                        height: 2.36, depth: 0.16, material: material, in: root)
            _ = section(edge: edge, side: side, offset: sign * (layout.doorwayWidth / 2 + 0.045),
                        y: 1.18, span: 0.10, height: 2.38, depth: 0.23, material: accent, in: root)
        }
        _ = section(edge: edge, side: side, y: 3, span: 4.08, height: 1.32, depth: 0.16, material: material, in: root)
        let plaque = section(edge: edge - inward * 0.12, side: side, y: 2.73, span: 2.72,
                             height: 0.57, depth: 0.12, material: accent, in: root)
        plaque.name = "store:" + place.id
        plaque.generateCollisionShapes(recursive: false)

        let mesh = MeshResource.generateText(place.name, extrusionDepth: 0.003,
                    font: UIFont.systemFont(ofSize: 0.245, weight: .semibold),
                    containerFrame: .zero, alignment: .center, lineBreakMode: .byClipping)
        let text = ModelEntity(mesh: mesh, materials: [solid(.white)])
        let rotation = simd_quatf(angle: -Float(side) * .pi / 2, axis: SIMD3(0, 1, 0))
        let front = edge - inward * 0.19
        text.orientation = rotation
        text.position = SIMD3(front.x, 2.73, front.y) - rotation.act(mesh.bounds.center)
        root.addChild(text)

        let display = edge + inward * 3.79
        _ = section(edge: display, side: side, y: 0.55, span: 2.8, height: 1.1,
                    depth: 0.36, material: accent, in: root)
        _ = section(edge: display, side: side, y: 1.12, span: 2.9, height: 0.06,
                    depth: 0.42, material: solid(trim), in: root)
    }

    private func balustrade(_ edge: SIMD2<Float>, side: Int, in root: Entity) {
        for height: Float in [0.13, 0.52, 0.95] {
            _ = section(edge: edge, side: side, y: height, span: 4.08, height: 0.045,
                        depth: height > 0.9 ? 0.096 : 0.036, material: solid(ink), in: root)
        }
        for offset: Float in [-1.93, -0.99, 0, 0.99, 1.93] {
            _ = section(edge: edge, side: side, offset: offset, y: 0.50, span: 0.045,
                        height: 1.0, depth: 0.055, material: solid(ink), in: root)
        }
        _ = section(edge: edge, side: side, y: -0.32, span: 4.04, height: 0.55,
                    depth: 0.22, material: solid(trim), in: root)
    }

    private func atrium(in root: Entity) {
        let inside = layout.atriumMax - layout.atriumMin
        let middle = (layout.atriumMax + layout.atriumMin) / 2
        box(SIMD3(middle, -3.15, middle), SIMD3(inside + 0.26, 0.24, inside + 0.26), solid(ceilingColor), in: root)
        box(SIMD3(middle, -2.94, middle), SIMD3(8.5, 0.18, 5.4), solid(trim), in: root)
        box(SIMD3(middle, -2.79, middle), SIMD3(7.9, 0.18, 4.8),
            solid(UIColor(red: 0.36, green: 0.52, blue: 0.46, alpha: 1)), in: root)

        for x in stride(from: middle - 2.8, through: middle + 2.8, by: 2.8) {
            box(SIMD3(x, -2.08, middle), SIMD3(0.16, 1.3, 0.16),
                solid(UIColor(red: 0.39, green: 0.29, blue: 0.23, alpha: 1)), in: root)
            for offset: Float in [-0.35, 0.35] {
                let leaves = ModelEntity(mesh: .generateSphere(radius: 0.65),
                    materials: [solid(UIColor(red: 0.20, green: 0.43, blue: 0.31, alpha: 1))])
                leaves.position = SIMD3(x + offset, -1.33, middle + offset)
                leaves.scale = SIMD3(1, 1.4, 0.85)
                root.addChild(leaves)
            }
        }

        for x in stride(from: layout.atriumMin, through: layout.atriumMax, by: 4) {
            box(SIMD3(x, 4.55, middle), SIMD3(0.13, 0.22, inside + 0.20), solid(ink), in: root)
        }
        for z in stride(from: layout.atriumMin, through: layout.atriumMax, by: 4) {
            box(SIMD3(middle, 4.55, z), SIMD3(inside + 0.20, 0.22, 0.13), solid(ink), in: root)
        }
    }
}

struct WalkJoystick: View {
    @Binding var movement: SIMD2<Float>

    var body: some View {
        let travel: CGFloat = 21
        ZStack {
            Circle().fill(.black.opacity(0.28))
            Circle().strokeBorder(.white.opacity(0.75), lineWidth: 1.5)
            Circle()
                .fill(.white.opacity(0.94))
                .frame(width: 30, height: 30)
                .offset(x: CGFloat(movement.x) * travel, y: CGFloat(movement.y) * travel)
        }
        .frame(width: 79, height: 79)
        .contentShape(Circle())
        .gesture(DragGesture(minimumDistance: 0, coordinateSpace: .local)
            .onChanged { value in
                let offset = SIMD2(Float(value.location.x - 39.5), Float(value.location.y - 39.5))
                movement = offset / max(Float(travel), simd_length(offset))
            }
            .onEnded { _ in movement = .zero })
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Walk joystick")
        .accessibilityHint("Drag to move forward, backward, or sideways.")
    }
}
