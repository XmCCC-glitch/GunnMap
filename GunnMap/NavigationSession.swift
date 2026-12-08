import Foundation
import Observation
import simd

struct WalkPose: Equatable {
    var point: SIMD2<Float>
    var yaw: Float

    var forward: SIMD2<Float> { SIMD2(sin(yaw), -cos(yaw)) }

    var heading: Int {
        let quadrant = Int((yaw / (.pi / 2)).rounded())
        return (quadrant % 4 + 4) % 4
    }
}

struct MallLayout {
    struct Cell: Hashable {
        let x: Int
        let z: Int

        // North, east, south, west. This order is shared by the map and route instructions.
        static let directions = [
            Cell(x: 0, z: -1), Cell(x: 1, z: 0), Cell(x: 0, z: 1), Cell(x: -1, z: 0)
        ]

        func neighbor(_ heading: Int) -> Self {
            let step = Self.directions[heading]
            return Self(x: x + step.x, z: z + step.z)
        }
    }

    let cellSize: Float = 4
    let side = 6
    let doorwayWidth: Float = 1.8
    let stores: [Cell: String] = [
        Cell(x: 4, z: -1): "bookshop",
        Cell(x: 1, z: 6): "cafe",
        Cell(x: 6, z: 3): "market",
        Cell(x: -1, z: 1): "gallery",
        Cell(x: 6, z: 1): "sports",
        Cell(x: -1, z: 4): "guest-services"
    ]

    var initialPose: WalkPose { WalkPose(point: center(Cell(x: 0, z: 5)), yaw: 0) }
    var atriumMin: Float { cellSize }
    var atriumMax: Float { Float(side - 1) * cellSize }
    var extent: Float { Float(side + 2) * cellSize }

    var cells: [Cell] {
        let ring = (0..<side).flatMap { z in
            (0..<side).map { Cell(x: $0, z: z) }.filter(isRing)
        }
        return ring + stores.keys.sorted { ($0.z, $0.x) < ($1.z, $1.x) }
    }

    func isAtrium(_ cell: Cell) -> Bool {
        (1..<(side - 1)).contains(cell.x) && (1..<(side - 1)).contains(cell.z)
    }

    func isRing(_ cell: Cell) -> Bool {
        (0..<side).contains(cell.x) && (0..<side).contains(cell.z) && !isAtrium(cell)
    }

    func center(_ cell: Cell) -> SIMD2<Float> {
        SIMD2((Float(cell.x) + 0.5) * cellSize, (Float(cell.z) + 0.5) * cellSize)
    }

    func cell(at point: SIMD2<Float>) -> Cell {
        Cell(x: Int(floor(point.x / cellSize)), z: Int(floor(point.y / cellSize)))
    }

    func store(_ id: String) -> Cell? { stores.first { $0.value == id }?.key }

    func contains(_ cell: Cell) -> Bool { isRing(cell) || stores[cell] != nil }

    func heading(from cell: Cell, to other: Cell) -> Int? {
        Cell.directions.indices.first { cell.neighbor($0) == other }
    }

    func connects(_ a: Cell, _ b: Cell) -> Bool {
        contains(a) && contains(b) && heading(from: a, to: b) != nil &&
            (isRing(a) || isRing(b))
    }

    func doorway(between a: Cell, and b: Cell) -> SIMD2<Float> {
        (center(a) + center(b)) / 2
    }

    func canStand(at point: SIMD2<Float>) -> Bool {
        let current = cell(at: point)
        guard contains(current) else { return false }
        let radius: Float = 0.26
        for offset in [SIMD2<Float>(radius, 0), SIMD2(-radius, 0), SIMD2(0, radius), SIMD2(0, -radius)] {
            let other = cell(at: point + offset)
            guard current != other else { continue }
            guard connects(current, other) else { return false }
            if stores[current] != nil || stores[other] != nil {
                let middle = doorway(between: current, and: other)
                let sideways = current.x == other.x ? abs(point.x - middle.x) : abs(point.y - middle.y)
                if sideways > doorwayWidth / 2 - radius { return false }
            }
        }
        return true
    }

    func route(from start: Cell, to end: Cell) -> [Cell] {
        guard contains(start), contains(end) else { return [] }
        var queue = [[start]]
        var visited = Set([start])
        var index = 0
        while index < queue.count {
            let path = queue[index]
            index += 1
            guard let last = path.last else { continue }
            if last == end { return path }
            for side in Cell.directions.indices {
                let next = last.neighbor(side)
                if connects(last, next), visited.insert(next).inserted { queue.append(path + [next]) }
            }
        }
        return []
    }

    func waypoints(for route: [Cell], from point: SIMD2<Float>) -> [SIMD2<Float>] {
        guard route.count > 1 else { return [] }
        let first = route[0]
        let next = route[1]
        var points = [point]
        // Stay on the aisle centerline before crossing a wall or turning.
        let nextCenter = center(next)
        let alignment = first.x == next.x ? SIMD2(nextCenter.x, point.y) : SIMD2(point.x, nextCenter.y)
        if simd_distance(point, alignment) > 0.35 { points.append(alignment) }
        points += route.dropFirst().map(center)
        if let last = route.last, stores[last] != nil {
            points[points.count - 1] = doorway(between: route[route.count - 2], and: last)
        }
        return points
    }
}

@MainActor
@Observable
final class NavigationSession {
    enum Phase {
        case explore, locating, guiding, relocalizing, arrived

        var showsRoute: Bool { self == .locating || self == .guiding || self == .relocalizing }
        var isScanning: Bool { self == .locating || self == .relocalizing }
    }

    struct Maneuver {
        let title: String
        let symbol: String
    }

    let layout: MallLayout
    private(set) var pose: WalkPose
    private(set) var lastConfirmed: WalkPose
    private(set) var destination: CampusPlace?
    private(set) var phase: Phase = .explore
    @ObservationIgnored private var scan: Task<Void, Never>?
    @ObservationIgnored private var testedRecovery = false

    init(layout: MallLayout) {
        self.layout = layout
        let initialPose = layout.initialPose
        pose = initialPose
        lastConfirmed = initialPose
    }

    var route: [MallLayout.Cell] {
        guard let destination, let target = layout.store(destination.id) else { return [] }
        return layout.route(from: layout.cell(at: lastConfirmed.point), to: target)
    }

    var routePoints: [SIMD2<Float>] { layout.waypoints(for: route, from: lastConfirmed.point) }

    var remainingFeet: Int { feet(along: routePoints) }

    var maneuver: Maneuver? {
        let path = route
        guard path.count > 1, let direction = layout.heading(from: path[0], to: path[1]) else { return nil }
        switch (direction - lastConfirmed.heading + 4) % 4 {
        case 1: return Maneuver(title: "Turn right", symbol: "arrow.turn.up.right")
        case 2: return Maneuver(title: "Turn around", symbol: "arrow.uturn.down")
        case 3: return Maneuver(title: "Turn left", symbol: "arrow.turn.up.left")
        default: break
        }
        for index in 1..<(path.count - 1) {
            guard let following = layout.heading(from: path[index], to: path[index + 1]),
                  following != direction else { continue }
            let right = (following - direction + 4) % 4 == 1
            let distance = feet(along: layout.waypoints(for: Array(path.prefix(index + 1)), from: lastConfirmed.point))
            return Maneuver(title: "Turn \(right ? "right" : "left") in \(distance) ft",
                            symbol: right ? "arrow.turn.up.right" : "arrow.turn.up.left")
        }
        return Maneuver(title: "Continue for \(remainingFeet) ft", symbol: "arrow.up")
    }

    func supportsRoute(to place: CampusPlace) -> Bool { layout.store(place.id) != nil }

    func isAtDoor(_ place: CampusPlace) -> Bool {
        layout.store(place.id) == layout.cell(at: pose.point)
    }

    func start(toward place: CampusPlace) {
        guard supportsRoute(to: place) else { return }
        stop()
        destination = place
        if isAtDoor(place) {
            phase = .arrived
        } else {
            phase = .locating
            scheduleScan(for: .milliseconds(940))
        }
    }

    func stop() {
        scan?.cancel()
        scan = nil
        destination = nil
        phase = .explore
        lastConfirmed = pose
        testedRecovery = false
    }

    func turn(by radians: Float) {
        guard radians != 0 else { return }
        pose.yaw = (pose.yaw + radians).truncatingRemainder(dividingBy: 2 * .pi)
        if !phase.isScanning { lastConfirmed = pose }
    }

    func walk(_ input: SIMD2<Float>, seconds: Float) {
        guard input != .zero, seconds > 0 else { return }
        let forward = pose.forward
        let right = SIMD2(-forward.y, forward.x)
        let delta = (right * input.x - forward * input.y) * (min(seconds, 0.06) * 3.0)
        let previous = layout.cell(at: pose.point)
        let horizontal = SIMD2(pose.point.x + delta.x, pose.point.y)
        if layout.canStand(at: horizontal) { pose.point = horizontal }
        let vertical = SIMD2(pose.point.x, pose.point.y + delta.y)
        if layout.canStand(at: vertical) { pose.point = vertical }
        guard !phase.isScanning else { return }
        let current = layout.cell(at: pose.point)
        if phase == .guiding, !testedRecovery, current != previous, turns(at: current) {
            testedRecovery = true
            phase = .relocalizing
            scheduleScan(for: .milliseconds(1200))
            return
        }
        lastConfirmed = pose
        confirmArrival()
    }

    private func turns(at cell: MallLayout.Cell) -> Bool {
        let path = route
        guard path.count > 2, let index = path.firstIndex(of: cell),
              index > 0, index + 1 < path.count else { return false }
        return layout.heading(from: path[index - 1], to: cell) != layout.heading(from: cell, to: path[index + 1])
    }

    private func confirmArrival() {
        if phase == .guiding, let destination, isAtDoor(destination) { phase = .arrived }
    }

    private func scheduleScan(for duration: Duration) {
        scan?.cancel()
        scan = Task { [weak self] in
            try? await Task.sleep(for: duration)
            guard !Task.isCancelled, let self, phase.isScanning else { return }
            lastConfirmed = pose
            phase = .guiding
            confirmArrival()
        }
    }

    private func feet(along points: [SIMD2<Float>]) -> Int {
        let distance = zip(points, points.dropFirst()).reduce(Float.zero) { $0 + simd_distance($1.0, $1.1) }
        return Int((distance * 3.28084).rounded())
    }
}
