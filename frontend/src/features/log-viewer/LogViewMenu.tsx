import { ChevronDownIcon } from '../../components/icons'
import { Button } from '../../components/ui/Button'
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
} from '../../components/ui/Menu'
import { sinceOptions, tailOptions } from './log-options'
import type { LogView } from './useLogViewer'

/** What is streamed, how it reads, and what to do with it. */
export function LogViewMenu({ view }: { view: LogView }) {
  return (
    <Menu
      className="log-view-menu"
      trigger={
        <Button size="sm">
          View
          <ChevronDownIcon aria-hidden="true" />
        </Button>
      }
    >
      <div className="log-view-menu-column">
        <MenuLabel>Since</MenuLabel>
        <MenuRadioGroup label="Since" value={view.since} onValueChange={view.setSince}>
          {sinceOptions.map((option) => (
            <MenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        <MenuSeparator />
        <MenuLabel>Lines to start with</MenuLabel>
        <MenuRadioGroup
          label="Lines to start with"
          value={String(view.tailLines)}
          onValueChange={(value) => view.setTailLines(Number(value))}
        >
          {tailOptions.map((option) => (
            <MenuRadioItem key={option} value={String(option)}>
              {option.toLocaleString()}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </div>
      <div className="log-view-menu-column">
        <MenuLabel>Show</MenuLabel>
        <MenuCheckboxItem checked={view.showTimestamps} onCheckedChange={view.setShowTimestamps}>
          Timestamps
        </MenuCheckboxItem>
        <MenuCheckboxItem checked={view.showPods} onCheckedChange={view.setShowPods}>
          Pod column
        </MenuCheckboxItem>
        <MenuCheckboxItem checked={view.wrap} onCheckedChange={view.setWrap}>
          Wrap lines
        </MenuCheckboxItem>
        <MenuCheckboxItem checked={view.rawJson} onCheckedChange={view.setRawJson}>
          Raw JSON
        </MenuCheckboxItem>
        <MenuSeparator />
        <MenuLabel>Stream</MenuLabel>
        <MenuCheckboxItem checked={view.previous} onCheckedChange={view.setPrevious}>
          Previous container
        </MenuCheckboxItem>
        <MenuCheckboxItem checked={view.serverFilter} onCheckedChange={view.changeServerFilter}>
          Only stream lines matching the search
        </MenuCheckboxItem>
        <MenuSeparator />
        <MenuItem disabled={view.visible.length === 0} onSelect={() => void view.copyVisible()}>
          Copy visible lines
        </MenuItem>
        <MenuItem disabled={view.lines.length === 0} onSelect={view.download}>
          Download logs
        </MenuItem>
        <MenuItem disabled={view.lines.length === 0} onSelect={view.clearLines}>
          Clear
        </MenuItem>
        {view.canFullscreen && (
          <MenuItem onSelect={view.toggleFullscreen}>
            {view.fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          </MenuItem>
        )}
      </div>
    </Menu>
  )
}
