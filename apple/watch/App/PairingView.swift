import SwiftUI

/// Device-code pairing: the Watch shows a code, the user approves it at yashhooda.ai/#watch.
struct PairingView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        ScrollView {
            VStack(spacing: 10) {
                switch model.phase {
                case .pairing(let code, _):
                    Text("Go to")
                        .font(.footnote).foregroundStyle(.secondary)
                    Text("yashhooda.ai/#watch")
                        .font(.footnote.weight(.semibold))
                        .multilineTextAlignment(.center)
                    Text(code)
                        .font(.system(.title3, design: .monospaced).weight(.bold))
                        .minimumScaleFactor(0.6)
                        .lineLimit(1)
                        .padding(.vertical, 4)
                        .accessibilityLabel(code.map(String.init).joined(separator: " "))
                    HStack(spacing: 6) {
                        ProgressView().frame(width: 18, height: 18)
                        Text("Waiting…").font(.footnote).foregroundStyle(.secondary)
                    }
                    Button("Cancel", role: .cancel) { model.cancelPairing() }
                        .padding(.top, 4)

                default:
                    Image(systemName: "sparkles")
                        .font(.title2)
                        .foregroundStyle(.tint)
                    Text("HoodaAgents")
                        .font(.headline)
                    Text("Pair with your yashhooda.ai account to start asking.")
                        .font(.footnote)
                        .multilineTextAlignment(.center)
                        .foregroundStyle(.secondary)
                    Button("Pair") { model.startPairing() }
                        .buttonStyle(.borderedProminent)
                    if let err = model.pairingError {
                        Text(err).font(.footnote).foregroundStyle(.red).multilineTextAlignment(.center)
                    }
                }
            }
            .frame(maxWidth: .infinity)
        }
        .navigationTitle("Pair")
    }
}
