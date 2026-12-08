# GunnMap development agreements

GunnMap is a native iPhone app for Gunn High School students and visitors. Build it with Swift and SwiftUI. Write project documentation and user-facing copy in English.

## Interface

- Follow [Apple’s Human Interface Guidelines for augmented reality](https://developer.apple.com/design/human-interface-guidelines/augmented-reality). Use native iOS controls, typography, and sheets. Check overlay contrast against changing camera imagery, and support Dynamic Type, VoiceOver, and Reduce Motion.
- Keep the hallway in view. Show the next maneuver at the top of the screen and keep the destination, remaining distance, and End within easy reach. Open the full route from the mini-map and return to the same navigation session when it closes. Give screen space to the information and actions needed at each step.

## Navigation

- Keep route progress, maneuvers, remaining distance, and arrival in one shared navigation session. Feed sample and live position and tracking observations through a small, common interface. Keep AR framework types in the device-specific implementation and derive both presentations from the same navigation state.
- Start or resume guidance after confirming position and heading in the campus route’s coordinate frame. During uncertain tracking, hold the last confirmed position and progress, dim that position on the map, hide the floor arrows, and prompt the user to scan. Base arrival on a confirmed position at the selected destination. Accept only current observations from the active session and localization attempt.

## Ask AI

- Use the OpenAI Responses API with `gpt-6.1-terra` and `high` reasoning. Send the relevant campus reference material and the user’s question. Validate destination suggestions against the campus directory and let the user choose before starting a route. Preserve the current selection and route when a request fails or yields no clear match.
- For local development, the host-side API caller reads the existing AI Playground key file directly. Keep the key on the development host or server and out of the iOS app, repository, and logs.

## Development and verification

1. Build and verify the complete SwiftUI flow with repeatable sample data first. Use two classrooms on one floor with one turn. Check destination selection, initial scan, floor arrows and the larger turn cue, the full-map round trip, tracking loss and recovery, arrival with a door label and Done, and ending navigation.
2. Have the project owner walk through the verified UI before integrating ARKit, RealityKit, and Apple Vision.
3. Use Xcode for iOS builds and device testing. After each core AR module, test on an iPhone along the campus pilot route. Verify localization and recovery, floor arrow alignment through the turn, and arrival at the correct door.
