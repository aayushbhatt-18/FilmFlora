import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels'
import { TopBar } from '@renderer/components/topbar/TopBar'
import { AssetLibrary } from '@renderer/components/library/AssetLibrary'
import { PreviewPlayer } from '@renderer/components/preview/PreviewPlayer'
import { Inspector } from '@renderer/components/inspector/Inspector'
import { TimelinePanel } from '@renderer/components/timeline/TimelinePanel'

/**
 * Four resizable regions: library | preview | inspector on top, timeline below.
 * Sizes persist per user in localStorage (keys contain "filmflora.layout").
 */
export function EditorLayout() {
  const vertical = useDefaultLayout({ id: 'filmflora.layout.vertical', storage: localStorage })
  const top = useDefaultLayout({ id: 'filmflora.layout.top', storage: localStorage })

  return (
    <div className="flex h-full flex-col bg-app">
      <TopBar />
      <Group
        orientation="vertical"
        id="filmflora-vertical"
        defaultLayout={vertical.defaultLayout}
        onLayoutChanged={vertical.onLayoutChanged}
        className="min-h-0 flex-1"
      >
        <Panel id="workspace" defaultSize="58" minSize={260}>
          <Group orientation="horizontal" id="filmflora-top" defaultLayout={top.defaultLayout} onLayoutChanged={top.onLayoutChanged} className="h-full">
            <Panel id="library" defaultSize="30" minSize={300}>
              <AssetLibrary />
            </Panel>
            <Separator className="splitter" />
            <Panel id="preview" defaultSize="44" minSize={360}>
              <PreviewPlayer />
            </Panel>
            <Separator className="splitter" />
            <Panel id="inspector" defaultSize="26" minSize={280}>
              <Inspector />
            </Panel>
          </Group>
        </Panel>
        <Separator className="splitter" />
        <Panel id="timeline" defaultSize="42" minSize={190}>
          <TimelinePanel />
        </Panel>
      </Group>
    </div>
  )
}
