import SwiftUI
import WidgetKit

/// Launcher for the Smart Stack and watch-face complications: one tap opens HoodaAgents.
struct LauncherEntry: TimelineEntry { let date: Date }

struct LauncherProvider: TimelineProvider {
    func placeholder(in context: Context) -> LauncherEntry { LauncherEntry(date: .now) }
    func getSnapshot(in context: Context, completion: @escaping (LauncherEntry) -> Void) { completion(LauncherEntry(date: .now)) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<LauncherEntry>) -> Void) {
        completion(Timeline(entries: [LauncherEntry(date: .now)], policy: .never))
    }
}

struct LauncherView: View {
    @Environment(\.widgetFamily) private var family

    var body: some View {
        switch family {
        case .accessoryRectangular:
            HStack(spacing: 6) {
                Image(systemName: "sparkles")
                VStack(alignment: .leading) {
                    Text("HoodaAgents").font(.headline)
                    Text("Tap to ask").font(.caption).foregroundStyle(.secondary)
                }
            }
            .containerBackground(.fill.tertiary, for: .widget)
        case .accessoryInline:
            Label("Ask HoodaAgents", systemImage: "sparkles")
                .containerBackground(.fill.tertiary, for: .widget)
        default:
            ZStack {
                AccessoryWidgetBackground()
                Image(systemName: "sparkles").font(.title3)
            }
            .containerBackground(.fill.tertiary, for: .widget)
        }
    }
}

@main
struct HoodaAgentsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "HoodaAgentsLauncher", provider: LauncherProvider()) { _ in
            LauncherView()
        }
        .configurationDisplayName("HoodaAgents")
        .description("Open HoodaAgents from your watch face or Smart Stack.")
        .supportedFamilies([.accessoryCircular, .accessoryRectangular, .accessoryInline, .accessoryCorner])
    }
}
