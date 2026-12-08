import SwiftUI
import simd

struct RouteDiagram: View {
    let layout: MallLayout
    let directory: CampusDirectory
    let path: [SIMD2<Float>]
    let pose: WalkPose
    let uncertain: Bool
    let compact: Bool
    var selected: CampusPlace? = nil
    var select: ((CampusPlace) -> Void)? = nil

    private struct Projection {
        let origin: CGPoint
        let scale: CGFloat
        let cell: Float

        func screen(_ point: SIMD2<Float>) -> CGPoint {
            CGPoint(x: origin.x + CGFloat(point.x + cell) * scale,
                    y: origin.y + CGFloat(point.y + cell) * scale)
        }

        func world(_ point: CGPoint) -> SIMD2<Float> {
            SIMD2(Float((point.x - origin.x) / scale) - cell,
                  Float((point.y - origin.y) / scale) - cell)
        }
    }

    var body: some View {
        GeometryReader { geometry in
            let inset: CGFloat = compact ? 5 : 12
            let side = max(1, min(geometry.size.width, geometry.size.height) - inset * 2)
            let projection = Projection(
                origin: CGPoint(x: (geometry.size.width - side) / 2, y: (geometry.size.height - side) / 2),
                scale: side / CGFloat(layout.extent), cell: layout.cellSize)
            diagram(projection)
                .contentShape(Rectangle())
                .gesture(SpatialTapGesture().onEnded { tap in
                    guard let select, let id = layout.stores[layout.cell(at: projection.world(tap.location))],
                          let place = directory.place(id: id) else { return }
                    select(place)
                }, including: select == nil ? .none : .all)
        }
        .background(Color.gunnMapSurface)
        .accessibilityLabel(uncertain ? "Floor map, last confirmed position" : "Floor map, current position")
        .accessibilityValue(positionDescription)
    }

    private var positionDescription: String {
        let headings = ["north", "east", "south", "west"]
        return "\(Int((pose.point.x * 10).rounded())) east, \(Int((pose.point.y * 10).rounded())) south, facing \(headings[pose.heading])"
    }

    private func diagram(_ projection: Projection) -> some View {
        Canvas { context, _ in
            let unit = CGFloat(layout.cellSize) * projection.scale
            let half = unit / 2
            let active = uncertain ? Color.gray : .gunnBlue
            let ringOrigin = projection.screen(SIMD2(0, 0))
            let ringBounds = CGRect(origin: ringOrigin, size: CGSize(width: unit * CGFloat(layout.side),
                                                                      height: unit * CGFloat(layout.side)))
            let ring = Path(roundedRect: ringBounds, cornerRadius: compact ? 2 : 5)
            context.fill(ring, with: .color(.white))
            context.stroke(ring, with: .color(Color.gunnInk.opacity(0.18)), lineWidth: 0.8)

            let voidOrigin = projection.screen(SIMD2(layout.atriumMin, layout.atriumMin))
            let voidSize = CGFloat(layout.atriumMax - layout.atriumMin) * projection.scale
            let voidRect = CGRect(origin: voidOrigin, size: CGSize(width: voidSize, height: voidSize))
            let atrium = Path(roundedRect: voidRect, cornerRadius: compact ? 1 : 3)
            context.fill(atrium, with: .color(Color(red: 0.82, green: 0.90, blue: 0.88)))
            context.stroke(atrium, with: .color(Color.gunnInk.opacity(0.23)), lineWidth: compact ? 0.6 : 1)
            if !compact {
                context.draw(Text("Atrium").font(.caption.weight(.medium)).foregroundStyle(.secondary),
                             at: CGPoint(x: voidRect.midX, y: voidRect.midY))
            }

            for (cell, id) in layout.stores {
                let center = projection.screen(layout.center(cell))
                let rect = CGRect(x: center.x - half, y: center.y - half, width: unit, height: unit)
                let room = Path(roundedRect: rect.insetBy(dx: 0.85, dy: 0.85), cornerRadius: compact ? 1.5 : 4)
                context.fill(room, with: .color(selected?.id == id ? .gunnPaleBlue : Color.white))
                context.stroke(room, with: .color(selected?.id == id ? .gunnBlue : Color.gunnInk.opacity(0.21)),
                               lineWidth: compact ? 0.5 : 1)
                if !compact, let place = directory.place(id: id) {
                    let label = Text(place.name.replacingOccurrences(of: " ", with: "\n"))
                        .font(.system(size: 8, weight: .semibold)).foregroundStyle(Color.gunnInk)
                    context.draw(label, at: center)
                }
            }

            if let first = path.first {
                var route = Path()
                route.move(to: projection.screen(first))
                for point in path.dropFirst() { route.addLine(to: projection.screen(point)) }
                context.stroke(route, with: .color(active), style: StrokeStyle(lineWidth: compact ? 1.6 : 3.4,
                                                                              lineCap: .round, lineJoin: .round))
            }

            let center = projection.screen(pose.point)
            let radius: CGFloat = compact ? 4.7 : 7.6
            let dot = Path(ellipseIn: CGRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2))
            context.fill(dot, with: .color(.white))
            context.stroke(dot, with: .color(active.opacity(0.4)), lineWidth: 0.6)
            let forward = CGSize(width: CGFloat(pose.forward.x), height: CGFloat(pose.forward.y))
            let right = CGSize(width: -forward.height, height: forward.width)
            var arrow = Path()
            arrow.move(to: CGPoint(x: center.x + forward.width * radius * 0.82,
                                   y: center.y + forward.height * radius * 0.82))
            for side: CGFloat in [-1, 1] {
                arrow.addLine(to: CGPoint(x: center.x - forward.width * radius * 0.42 + right.width * radius * 0.49 * side,
                                          y: center.y - forward.height * radius * 0.42 + right.height * radius * 0.49 * side))
            }
            arrow.closeSubpath()
            context.fill(arrow, with: .color(active))
        }
    }
}
