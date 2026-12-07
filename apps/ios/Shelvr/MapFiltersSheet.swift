import ShelvrKit
import SwiftUI

struct MapFiltersSheet: View {
  @Environment(\.copy) private var copy
  let scene: MapScene
  let filters: MapFilters
  let apply: (MapFilters) -> Void
  let done: () -> Void

  var body: some View {
    NavigationStack {
      PaletteList {
        if scene.showsWentSwitch {
          Section(copy("map.visitStatus")) {
            Picker(copy("map.visitStatus"), selection: Binding(
              get: { scene.filters.went },
              set: { value in var next = filters; next.went = value; apply(next) })) {
              Text(copy("map.filterAll")).tag(WentFilter.all)
              Text(copy("passport.wantToGo")).tag(WentFilter.want)
              Text(copy("passport.wentNoDate")).tag(WentFilter.went)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
          }
        }
        Section {
          ForEach(scene.chips, id: \.self) { kind in
            let selected = filters.kinds.contains(kind)
            Button {
              var next = filters
              if next.kinds.insert(kind).inserted {
                Analytics.capture("map_filter_selected", ["kind": kind.rawValue])
              } else { next.kinds.remove(kind) }
              apply(next)
            } label: {
              HStack {
                Image(systemName: kind.mapSymbol)
                  .foregroundStyle(Color(uiColor: MapPinPalette.color(for: kind)))
                  .frame(width: 24)
                  .accessibilityHidden(true)
                Text(copy(kind.labelKey))
                Spacer()
                Text(scene.chipCounts[kind, default: 0].formatted()).foregroundStyle(.secondary)
                Image(systemName: "checkmark").opacity(selected ? 1 : 0).accessibilityHidden(true)
              }
              .contentShape(Rectangle())
            }
            .accessibilityAddTraits(selected ? .isSelected : [])
          }
        }
      }
      .sheetTitle(copy("map.filters"))
      .toolbar {
        if scene.filters.activeCount > 0 {
          ToolbarItem(placement: .topBarLeading) {
            Button(copy("map.clearCategoryFilters")) {
              var next = filters
              next.kinds = []
              next.went = .all
              apply(next)
            }
          }
        }
        ToolbarItem(placement: .confirmationAction) { Button(copy("common.done"), action: done) }
      }
    }
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
    .paletteSheet()
  }
}
