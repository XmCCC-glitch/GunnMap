import Foundation

struct CampusPoint: Decodable, Equatable {
    let x: Double
    let y: Double

    init(from decoder: Decoder) throws {
        var values = try decoder.unkeyedContainer()
        x = try values.decode(Double.self)
        y = try values.decode(Double.self)
    }

    init(x: Double, y: Double) {
        self.x = x
        self.y = y
    }
}

struct CampusPlace: Decodable, Identifiable, Equatable {
    enum Kind: String, Decodable {
        case room, building, facility

        var label: String {
            switch self {
            case .room: "Room"
            case .building: "Building"
            case .facility: "Campus facility"
            }
        }

        var symbol: String {
            switch self {
            case .room: "door.left.hand.closed"
            case .building: "building.2"
            case .facility: "mappin"
            }
        }
    }

    let id: String
    let name: String
    let roomNumber: String?
    let kind: Kind
    let building: String?
    let floor: String?
    let description: String?
    let aliases: [String]
    let polygons: [[CampusPoint]]

    var floorLabel: String? { floor.map { "Floor \($0)" } }

    var subtitle: String {
        let location = [building, floorLabel].compactMap { $0 }.joined(separator: " · ")
        return location.isEmpty ? kind.label : location
    }

    var outlineCenter: CampusPoint? {
        guard let outline = polygons.first, !outline.isEmpty else { return nil }
        return CampusPoint(
            x: outline.map(\.x).reduce(0, +) / Double(outline.count),
            y: outline.map(\.y).reduce(0, +) / Double(outline.count)
        )
    }

    fileprivate var searchKeys: [String] {
        (aliases + [id, name] + [roomNumber].compactMap { $0 }).map(CampusDirectory.normalize)
    }

    fileprivate func contains(_ point: CampusPoint) -> Bool {
        polygons.contains { outline in
            guard var previous = outline.last else { return false }
            var inside = false
            for vertex in outline {
                if (vertex.y > point.y) != (previous.y > point.y) {
                    let crossing = (previous.x - vertex.x) * (point.y - vertex.y)
                        / (previous.y - vertex.y) + vertex.x
                    if point.x < crossing { inside.toggle() }
                }
                previous = vertex
            }
            return inside
        }
    }
}

struct CampusDirectory: Decodable {
    let source: URL?
    let mapSource: URL?
    let name: String?
    let mapTitle: String?
    let featuredPlaceIDs: [String]?
    let mapWidth: Int
    let mapHeight: Int
    let places: [CampusPlace]

    var venueName: String { name ?? "Gunn High School" }
    var mapHeading: String { mapTitle ?? "Campus map" }

    var featured: [CampusPlace] {
        (featuredPlaceIDs ?? ["R135", "R139", "R025", "building-BG"]).compactMap(place(id:))
    }

    func place(id: String) -> CampusPlace? {
        places.first { $0.id == id }
    }

    func search(_ input: String) -> [CampusPlace] {
        let query = Self.normalize(input)
        guard !query.isEmpty else { return featured }
        let exact = places.filter { $0.searchKeys.contains(query) }
        if !exact.isEmpty { return exact }

        return places.filter { place in
            place.searchKeys.contains { key in
                key.hasPrefix(query) || (key.count >= 3 && query.contains(key))
            }
        }
    }

    func place(at point: CampusPoint) -> CampusPlace? {
        let matches = places.filter { $0.contains(point) }
        return matches.first { $0.kind != .building } ?? matches.first
    }

    fileprivate static func normalize(_ value: String) -> String {
        let folded = value.precomposedStringWithCompatibilityMapping
            .folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "en_US"))
        return String(folded.filter { $0.isLetter || $0.isNumber })
    }
}
