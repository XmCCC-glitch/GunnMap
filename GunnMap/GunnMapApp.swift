import SwiftUI

struct AppResources {
    let directory: CampusDirectory
    let folder: URL
    let layout = MallLayout()

    init() throws {
        guard let folder = Bundle.main.resourceURL?.appendingPathComponent("CampusData/Mall", isDirectory: true) else {
            throw CocoaError(.fileNoSuchFile)
        }
        self.folder = folder
        directory = try JSONDecoder().decode(CampusDirectory.self,
            from: Data(contentsOf: folder.appendingPathComponent("Directory.json")))
    }
}

extension Color {
    static let gunnInk = Color(red: 0.094, green: 0.137, blue: 0.173)
    static let gunnBlue = Color(red: 0.027, green: 0.424, blue: 0.847)
    static let gunnPaleBlue = Color(red: 0.906, green: 0.945, blue: 0.992)
    static let gunnMapSurface = Color(red: 0.929, green: 0.949, blue: 0.965)
}

@main
struct GunnMapApp: App {
    private let resources = Result { try AppResources() }

    var body: some Scene {
        WindowGroup {
            switch resources {
            case .success(let resources):
                CameraScreen(resources: resources)
            case .failure:
                ContentUnavailableView("Floor map unavailable", systemImage: "map",
                    description: Text("The mall files could not be loaded."))
            }
        }
    }
}
