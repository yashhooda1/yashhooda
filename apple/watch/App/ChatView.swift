import SwiftUI

struct ChatView: View {
    @EnvironmentObject var model: AppModel
    @State private var draft = ""

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 8) {
                    if model.messages.isEmpty {
                        Text("Ask anything. Tap below to dictate or Scribble.")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .padding(.vertical, 6)
                    }
                    ForEach(model.messages) { msg in
                        Bubble(message: msg).id(msg.id)
                    }
                    if model.isSending {
                        HStack(spacing: 6) {
                            ProgressView().frame(width: 16, height: 16)
                            Text("Thinking…").font(.footnote).foregroundStyle(.secondary)
                        }
                        .id("typing")
                    }
                    // watchOS shows dictation / Scribble / keyboard when this field is tapped.
                    TextField("Ask HoodaAgents", text: $draft)
                        .submitLabel(.send)
                        .disabled(model.isSending)
                        .onSubmit {
                            let text = draft
                            draft = ""
                            Task { await model.send(text) }
                        }
                        .id("input")
                }
            }
            .onChange(of: model.messages) { _, _ in
                withAnimation { proxy.scrollTo("input", anchor: .bottom) }
            }
        }
        .navigationTitle("HoodaAgents")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                NavigationLink { SettingsView() } label: { Image(systemName: "gearshape") }
            }
            if let left = model.remainingToday {
                ToolbarItem(placement: .topBarLeading) {
                    Text("\(left) left")
                        .font(.caption2)
                        .foregroundStyle(left <= 2 ? .orange : .secondary)
                        .accessibilityLabel("\(left) questions left today")
                }
            }
        }
        .task { await model.refreshUsage() }
    }
}

private struct Bubble: View {
    let message: ChatMessage

    var body: some View {
        HStack {
            if message.role == .user { Spacer(minLength: 16) }
            Text(message.text)
                .font(.footnote)
                .padding(.horizontal, 9)
                .padding(.vertical, 6)
                .background(background, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .foregroundStyle(message.isError ? .orange : .primary)
                .textSelection(.enabled)
            if message.role == .assistant { Spacer(minLength: 16) }
        }
    }

    private var background: Color {
        message.role == .user ? Color.accentColor.opacity(0.35) : Color.gray.opacity(0.22)
    }
}
