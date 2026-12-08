import SwiftUI

private struct AskAIReply: Decodable {
    let answer: String
    let destinationIDs: [String]

    private enum CodingKeys: String, CodingKey {
        case answer
        case destinationIDs = "destination_ids"
    }

    private struct ServiceError: Decodable { let error: String }

    static func fetch(_ question: String) async throws -> Self {
        #if targetEnvironment(simulator)
        let url = URL(string: "http://127.0.0.1:8768/api/mall-ask")!
        var request = URLRequest(url: url, timeoutInterval: 48)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["question": question])
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            let message = (try? JSONDecoder().decode(ServiceError.self, from: data))?.error
            throw NSError(domain: "GunnMap.AskAI", code: 1, userInfo: [
                NSLocalizedDescriptionKey: message ?? "Ask AI is unavailable. Directory search still works."
            ])
        }
        return try JSONDecoder().decode(Self.self, from: data)
        #else
        throw URLError(.notConnectedToInternet)
        #endif
    }
}

struct PlaceSearchSheet: View {
    let directory: CampusDirectory
    @Binding var query: String
    let select: (CampusPlace) -> Void
    @FocusState private var isSearching: Bool
    @State private var reply: AskAIReply?
    @State private var error: String?
    @State private var pending: Task<Void, Never>?

    var body: some View {
        let matches = directory.search(query)
        let suggested = (reply?.destinationIDs ?? []).compactMap(directory.place(id:))
        let results = suggested.isEmpty ? matches : suggested
        VStack(alignment: .leading, spacing: 13) {
            HStack(spacing: 9) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                TextField("Store or mall question", text: $query)
                    .focused($isSearching)
                    .submitLabel(.search)
                    .autocorrectionDisabled()
                    .accessibilityLabel("Search stores and facilities")
                    .onSubmit {
                        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
                        if matches.count == 1, let first = matches.first,
                           first.name.compare(text, options: [.caseInsensitive, .diacriticInsensitive]) == .orderedSame {
                            select(first)
                        } else {
                            ask()
                        }
                    }
                if pending != nil {
                    ProgressView().accessibilityLabel("Asking AI")
                } else if !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    Button(action: ask) {
                        Image(systemName: "arrow.up.circle.fill").font(.title2)
                            .foregroundStyle(Color.gunnBlue)
                            .frame(minWidth: 44, minHeight: 44)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Submit question to Ask AI")
                }
            }
            .padding(.horizontal, 15)
            .frame(minHeight: 47)
            .background(Color.gunnMapSurface, in: RoundedRectangle(cornerRadius: 15))
            .padding(.horizontal, 17)

            if let message = reply?.answer ?? error {
                Text(message)
                    .font(.subheadline)
                    .foregroundStyle(error == nil ? Color.gunnInk : .secondary)
                    .padding(.horizontal, 17)
            }

            if results.isEmpty, reply == nil, pending == nil, error == nil {
                ContentUnavailableView.search(text: query)
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        if query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                            Text("Places")
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(.secondary)
                                .padding(.bottom, 4)
                                .accessibilityAddTraits(.isHeader)
                        }
                        ForEach(results) { place in
                            Button {
                                select(place)
                            } label: {
                                PlaceRow(place: place)
                            }
                            .buttonStyle(.plain)
                            Divider().padding(.leading, 53)
                        }
                    }
                    .padding(.horizontal, 17)
                }
                .scrollDismissesKeyboard(.interactively)
            }
        }
        .padding(.top, 22)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .task { isSearching = true }
        .onChange(of: query) { _, _ in resetAnswer() }
        .onDisappear { pending?.cancel() }
    }

    private func resetAnswer() {
        pending?.cancel()
        pending = nil
        reply = nil
        error = nil
    }

    private func ask() {
        let question = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard pending == nil, !question.isEmpty else { return }
        resetAnswer()
        guard question.count <= 320 else {
            error = "Enter a question up to 320 characters."
            return
        }
        isSearching = false
        pending = Task {
            do {
                let result = try await AskAIReply.fetch(question)
                guard !Task.isCancelled else { return }
                reply = result
            } catch let failure {
                guard !Task.isCancelled else { return }
                error = failure is URLError ? "Couldn’t reach Ask AI. Directory search still works."
                    : failure.localizedDescription
            }
            pending = nil
        }
    }
}

struct PlaceRow: View {
    let place: CampusPlace

    var body: some View {
        HStack(spacing: 11) {
            Image(systemName: place.kind.symbol)
                .font(.body.weight(.semibold))
                .foregroundStyle(Color.gunnBlue)
                .frame(width: 41, height: 41)
                .background(Color.gunnPaleBlue, in: RoundedRectangle(cornerRadius: 12))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text(place.name).font(.headline)
                Text(place.subtitle).font(.subheadline).foregroundStyle(.secondary)
            }
            Spacer(minLength: 6)
            Image(systemName: "chevron.right")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
        }
        .padding(.vertical, 7)
        .frame(minHeight: 55)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

struct PlaceDetailsSheet: View {
    let place: CampusPlace
    let canStart: Bool
    let isAtDoor: Bool
    let backToSearch: (() -> Void)?
    let showMap: () -> Void
    let start: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 15) {
                HStack(alignment: .center, spacing: 10) {
                    if let backToSearch {
                        Button(action: backToSearch) {
                            Image(systemName: "chevron.left")
                                .font(.body.weight(.semibold))
                                .frame(width: 44, height: 44)
                                .background(Color.gunnMapSurface, in: Circle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Back to search")
                    }
                    VStack(alignment: .leading, spacing: 3) {
                        Text(place.name).font(.title2.weight(.bold)).accessibilityAddTraits(.isHeader)
                        Text(place.kind.label).font(.subheadline).foregroundStyle(.secondary)
                    }
                }
                if place.building != nil || place.floorLabel != nil {
                    VStack(alignment: .leading, spacing: 7) {
                        if let building = place.building {
                            Label(building, systemImage: "building.2")
                        }
                        if let floor = place.floorLabel {
                            Label(floor, systemImage: "square.3.layers.3d")
                        }
                    }
                    .font(.subheadline)
                    .foregroundStyle(Color.gunnInk.opacity(0.84))
                }

                if let description = place.description {
                    VStack(alignment: .leading, spacing: 5) {
                        Text("Description").font(.subheadline.weight(.semibold)).accessibilityAddTraits(.isHeader)
                        Text(description).font(.subheadline)
                    }
                }

                if isAtDoor {
                    Label("You’re at this door", systemImage: "checkmark.circle")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.green)
                } else if canStart {
                    Button(action: start) {
                        Text("Go").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .buttonBorderShape(.capsule)
                    .controlSize(.large)
                    .tint(.gunnBlue)
                    .accessibilityHint("Starts the indoor route")
                }
                if canStart || isAtDoor {
                    Button(action: showMap) {
                        Label("Show on map", systemImage: "map").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
                    .controlSize(.large)
                    .tint(.gunnBlue)
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 24)
            .padding(.bottom, 20)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

struct MapSheet: View {
    let resources: AppResources
    let session: NavigationSession
    let selected: CampusPlace?
    let select: (CampusPlace) -> Void

    private var showsRoute: Bool {
        selected == nil && (session.phase.showsRoute || session.phase == .arrived)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 13) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(showsRoute ? "Full route" : resources.directory.mapHeading)
                        .font(.title2.weight(.bold))
                        .accessibilityAddTraits(.isHeader)
                    Text(selected?.name ?? resources.directory.venueName)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                RouteDiagram(layout: session.layout, directory: resources.directory,
                             path: showsRoute ? session.routePoints : [],
                             pose: session.lastConfirmed, uncertain: session.phase.isScanning,
                             compact: false, selected: selected, select: select)
                    .frame(height: 275)
                    .clipShape(RoundedRectangle(cornerRadius: 15))
                if showsRoute, let destination = session.destination {
                    HStack {
                        Text(destination.name).font(.subheadline.weight(.semibold))
                        Spacer()
                        Text("\(session.remainingFeet) ft remaining").font(.subheadline).foregroundStyle(.secondary)
                    }
                }
            }
            .padding(.horizontal, 17)
            .padding(.top, 24)
            .padding(.bottom, 16)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
