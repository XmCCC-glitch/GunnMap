import SwiftUI

struct CameraScreen: View {
    enum Panel: Equatable {
        case search
        case place(CampusPlace, fromSearch: Bool)
        case map(CampusPlace?)
    }

    private struct Presentation: Identifiable {
        let id = UUID()
        var panel: Panel
    }

    let resources: AppResources
    @State private var session: NavigationSession
    @State private var movement: SIMD2<Float> = .zero
    @State private var presentation: Presentation?
    @State private var query = ""
    #if DEBUG
    @FocusState private var cameraFocused: Bool
    #endif

    init(resources: AppResources) {
        self.resources = resources
        _session = State(initialValue: NavigationSession(layout: resources.layout))
    }

    var body: some View {
        ZStack(alignment: .top) {
            MallScene(session: session, directory: resources.directory, assets: resources.folder,
                      movement: movement, paused: presentation != nil) { place in
                show(.place(place, fromSearch: false))
            }
            .ignoresSafeArea()
            #if DEBUG
            .focusable()
            .focused($cameraFocused)
            .focusEffectDisabled()
            .onKeyPress(phases: [.down, .repeat]) { press in
                guard presentation == nil else { return .ignored }
                switch press.characters.lowercased() {
                case "w": session.walk(SIMD2(0, -1), seconds: 0.06)
                case "s": session.walk(SIMD2(0, 1), seconds: 0.06)
                case "a": session.walk(SIMD2(-1, 0), seconds: 0.06)
                case "d": session.walk(SIMD2(1, 0), seconds: 0.06)
                default: return .ignored
                }
                return .handled
            }
            #endif

            LinearGradient(colors: [.black.opacity(0.48), .clear], startPoint: .top, endPoint: .bottom)
                .frame(height: 125)
                .ignoresSafeArea(edges: .top)
                .allowsHitTesting(false)
                .accessibilityHidden(true)

            VStack(spacing: 11) {
                if session.phase.showsRoute {
                    routeInstruction
                }
                Spacer(minLength: 8)
                HStack(alignment: .bottom) {
                    WalkJoystick(movement: $movement)
                        .accessibilityAction(named: Text("Move forward")) { nudge(SIMD2(0, -1)) }
                        .accessibilityAction(named: Text("Move backward")) { nudge(SIMD2(0, 1)) }
                        .accessibilityAction(named: Text("Move left")) { nudge(SIMD2(-1, 0)) }
                        .accessibilityAction(named: Text("Move right")) { nudge(SIMD2(1, 0)) }
                    Spacer()
                    mapButton
                }
                bottomPanel
            }
            .padding(.horizontal, 16)
            .padding(.top, 9)
            .padding(.bottom, 9)
            .environment(\.colorScheme, .light)
        }
        .preferredColorScheme(.dark)
        #if DEBUG
        .onAppear { cameraFocused = true }
        #endif
        .sheet(item: $presentation, onDismiss: focusCamera) { presented in
            let panel = presentation?.panel ?? presented.panel
            Group {
                switch panel {
                case .search:
                    PlaceSearchSheet(directory: resources.directory, query: $query) { place in
                        presentation?.panel = .place(place, fromSearch: true)
                    }
                case .place(let place, let fromSearch):
                    PlaceDetailsSheet(
                        place: place, canStart: session.supportsRoute(to: place), isAtDoor: session.isAtDoor(place),
                        backToSearch: fromSearch ? { presentation?.panel = .search } : nil,
                        showMap: { presentation?.panel = .map(place) },
                        start: {
                            session.start(toward: place)
                            presentation = nil
                        }
                    )
                case .map(let place):
                    MapSheet(resources: resources, session: session, selected: place) {
                        presentation?.panel = .place($0, fromSearch: false)
                    }
                }
            }
            .preferredColorScheme(.light)
            #if os(iOS)
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
            #endif
        }
    }

    private func focusCamera() {
        #if DEBUG
        cameraFocused = true
        #endif
    }

    private func nudge(_ direction: SIMD2<Float>) {
        for _ in 0..<4 { session.walk(direction, seconds: 0.06) }
    }

    private func show(_ destination: Panel) {
        movement = .zero
        presentation = Presentation(panel: destination)
    }

    private var routeInstruction: some View {
        let scanning = session.phase == .locating || session.phase == .relocalizing
        let title = scanning ? (session.phase == .locating ? "Finding your location" : "Finding your position again")
            : session.maneuver?.title ?? "Follow the route"
        return HStack(alignment: .top, spacing: 12) {
            Image(systemName: scanning ? "viewfinder" : session.maneuver?.symbol ?? "arrow.up")
                .font(.title2.weight(.semibold))
                .foregroundStyle(Color.gunnBlue)
                .frame(width: 43, height: 43)
                .background(Color.gunnPaleBlue, in: RoundedRectangle(cornerRadius: 13))
                .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.title3.weight(.semibold))
                if scanning {
                    Text("Slowly turn your phone to scan your surroundings.")
                        .font(.subheadline)
                        .foregroundStyle(Color.gunnInk.opacity(0.83))
                }
            }
            .frame(maxWidth: .infinity, minHeight: 43, alignment: .leading)
        }
        .padding(12)
        .foregroundStyle(Color.gunnInk)
        .background(.white.opacity(0.98), in: RoundedRectangle(cornerRadius: 23))
        .shadow(color: .black.opacity(0.14), radius: 10, y: 4)
        .accessibilityElement(children: .combine)
    }

    private var mapButton: some View {
        Button {
            show(.map(nil))
        } label: {
            ZStack(alignment: .topTrailing) {
                RouteDiagram(layout: session.layout, directory: resources.directory, path: session.routePoints,
                             pose: session.lastConfirmed, uncertain: session.phase.isScanning, compact: true)
                Image(systemName: "arrow.up.right")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Color.gunnInk)
                    .padding(5)
                    .background(.white.opacity(0.92), in: RoundedRectangle(cornerRadius: 6))
                    .padding(4)
            }
            .frame(width: 104, height: 99)
            .clipShape(RoundedRectangle(cornerRadius: 13))
            .padding(4)
            .background(.white, in: RoundedRectangle(cornerRadius: 17))
            .shadow(color: .black.opacity(0.15), radius: 8, y: 4)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(session.phase.showsRoute || session.phase == .arrived ? "Open full route" : "Open floor map")
        .accessibilityValue("Position \(Int((session.lastConfirmed.point.x * 10).rounded())), \(Int((session.lastConfirmed.point.y * 10).rounded())), heading \(session.lastConfirmed.heading)")
    }

    @ViewBuilder
    private var bottomPanel: some View {
        if session.phase == .arrived, let place = session.destination {
            HStack(spacing: 9) {
                Image(systemName: "checkmark")
                    .font(.headline)
                    .foregroundStyle(Color.gunnBlue)
                    .frame(width: 35, height: 35)
                    .background(Color.gunnPaleBlue, in: Circle())
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text("You’ve arrived").font(.headline)
                    Text(place.name).font(.subheadline).foregroundStyle(.secondary)
                }
                Spacer(minLength: 2)
                Button("Done") { session.stop() }
                    .buttonStyle(.borderedProminent)
                    .buttonBorderShape(.capsule)
                    .tint(.gunnBlue)
                    .controlSize(.large)
            }
            .padding(13)
            .foregroundStyle(Color.gunnInk)
            .background(.white, in: RoundedRectangle(cornerRadius: 24))
        } else if session.phase.showsRoute, let place = session.destination {
            HStack {
                VStack(alignment: .leading, spacing: 1) {
                    Text(place.name).font(.headline)
                    Text("\(session.remainingFeet) ft remaining")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button("End") { session.stop() }
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
                    .tint(.red)
                    .controlSize(.large)
            }
            .padding(.horizontal, 15)
            .padding(.vertical, 10)
            .foregroundStyle(Color.gunnInk)
            .background(.white, in: RoundedRectangle(cornerRadius: 23))
        } else {
            Button {
                query = ""
                show(.search)
            } label: {
                Label("Ask AI", systemImage: "magnifyingglass")
                    .font(.headline)
                    .frame(maxWidth: .infinity, minHeight: 55, alignment: .leading)
                    .padding(.horizontal, 19)
                    .foregroundStyle(Color.gunnInk)
                    .background(.white, in: Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Search stores and facilities")
        }
    }
}
