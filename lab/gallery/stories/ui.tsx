/** Stories of the UI kit, `src/web/ui/`. */
import * as stylex from "@stylexjs/stylex";
import { useRef, useState } from "react";
import { space, theme } from "../../../src/web/base/style/theme.stylex.ts";
import { ActionBar } from "../../../src/web/ui/action-bar.tsx";
import { AppIcon, type AppIconName } from "../../../src/web/ui/app-icon.tsx";
import { Badge } from "../../../src/web/ui/badge.tsx";
import { Button } from "../../../src/web/ui/button.tsx";
import { Checkbox } from "../../../src/web/ui/checkbox.tsx";
import { CommandLine } from "../../../src/web/ui/command-line.tsx";
import { ConfirmPopover } from "../../../src/web/ui/confirm-popover.tsx";
import { Disclosure } from "../../../src/web/ui/disclosure.tsx";
import { Dot } from "../../../src/web/ui/dot.tsx";
import { ErrorBox } from "../../../src/web/ui/error-box.tsx";
import { IconButton } from "../../../src/web/ui/icon-button.tsx";
import { InlineError } from "../../../src/web/ui/inline-error.tsx";
import { InlinePopover, useInlinePopover } from "../../../src/web/ui/inline-popover.tsx";
import { KeyHints } from "../../../src/web/ui/key-hints.tsx";
import { Keycap } from "../../../src/web/ui/keycap.tsx";
import { ListDialog } from "../../../src/web/ui/list-dialog.tsx";
import { Menu, MenuDivider, MenuItem } from "../../../src/web/ui/menu.tsx";
import { Meter } from "../../../src/web/ui/meter.tsx";
import { Popover } from "../../../src/web/ui/popover.tsx";
import { SegmentedControl } from "../../../src/web/ui/segmented-control.tsx";
import { SplitButton } from "../../../src/web/ui/split-button.tsx";
import { Switch } from "../../../src/web/ui/switch.tsx";
import { Tabs } from "../../../src/web/ui/tabs.tsx";
import { TextInput } from "../../../src/web/ui/text-input.tsx";
import { Hold, nothing, Row, Stack, type StoryGroup } from "../story.tsx";

const someIcons: AppIconName[] = [
  "add",
  "attach",
  "bot",
  "branch",
  "caution",
  "check",
  "clock",
  "close",
  "copy",
  "download",
  "edit",
  "external",
  "file",
  "folder",
  "gauge",
  "globe",
  "interaction",
  "launch",
  "model",
  "more",
  "permission",
  "plan",
  "queue",
  "quote",
  "refresh",
];

export const uiStories: StoryGroup = {
  id: "ui",
  title: "UI kit",
  folders: ["src/web/ui"],
  stories: [
    {
      file: "src/web/ui/button.tsx",
      show: () => (
        <Row>
          <Button>Default</Button>
          <Button variant="primary">Primary</Button>
          <Button variant="danger">Danger</Button>
          <Button variant="ghost">Ghost</Button>
          <Button size="small">Small</Button>
          <Button disabled>Disabled</Button>
        </Row>
      ),
    },
    {
      file: "src/web/ui/split-button.tsx",
      show: () => (
        <SplitButton
          variant="primary"
          onClick={nothing}
          menuLabel="More ways to launch"
          items={[
            { id: "name", label: "Launch with a new name", onSelect: nothing },
            { id: "copy", label: "Copy the command", detail: "For a terminal", onSelect: nothing },
          ]}
        >
          Launch
        </SplitButton>
      ),
    },
    {
      file: "src/web/ui/icon-button.tsx",
      hint: "The last three are quiet: they have no background on hover.",
      show: () => (
        <Row>
          <IconButton icon="edit" label="Edit" onClick={nothing} />
          <IconButton icon="trash" label="Delete" tone="danger" onClick={nothing} />
          <IconButton icon="wrap" label="Wrap" pressed onClick={nothing} />
          <IconButton icon="next" label="Next" size="default" onClick={nothing} />
          <IconButton variant="quiet" icon="copy" label="Copy" onClick={nothing} />
          <IconButton variant="quiet" icon="quote" label="Quote" onClick={nothing} />
          <IconButton variant="quiet" icon="trash" label="Delete" tone="danger" onClick={nothing} />
        </Row>
      ),
    },
    {
      file: "src/web/ui/action-bar.tsx",
      hint: "Here 5 actions have 3 slots.",
      show: () => (
        <ActionBar
          label="Sample actions"
          budget={3}
          actions={(["copy", "edit", "download", "external", "trash"] as const).map(
            (icon, priority) => ({
              id: icon,
              icon,
              label: icon,
              menuLabel: icon,
              priority,
              onSelect: nothing,
              tone: icon === "trash" ? "danger" : "default",
            }),
          )}
        />
      ),
    },
    {
      file: "src/web/ui/segmented-control.tsx",
      show: () => (
        <Row>
          <Hold start="light">
            {(value, onChange) => (
              <SegmentedControl
                label="Theme"
                value={value}
                onChange={onChange}
                options={[
                  { value: "system", label: "System" },
                  { value: "light", label: "Light" },
                  { value: "dark", label: "Dark" },
                ]}
              />
            )}
          </Hold>
          <Hold start="recent">
            {(value, onChange) => (
              <SegmentedControl
                label="Order"
                value={value}
                onChange={onChange}
                options={[
                  { value: "recent", label: "By recent activity", icon: "clock" },
                  { value: "directory", label: "By directory", icon: "folder" },
                ]}
              />
            )}
          </Hold>
        </Row>
      ),
    },
    {
      file: "src/web/ui/tabs.tsx",
      show: () => (
        <Hold start="here">
          {(value, onChange) => (
            <Tabs
              label="Sample"
              value={value}
              onChange={onChange}
              options={[
                { value: "here", label: "Launch here" },
                { value: "terminal", label: "From a terminal" },
              ]}
            >
              <p>The panel of “{value}”.</p>
            </Tabs>
          )}
        </Hold>
      ),
    },
    {
      file: "src/web/ui/text-input.tsx",
      show: () => (
        <Stack>
          <Hold start="~/work">
            {(value, onChange) => (
              <TextInput label="Folder" value={value} onChange={onChange} mono />
            )}
          </Hold>
          <Hold start="">
            {(value, onChange) => (
              <TextInput
                label="Notes"
                value={value}
                placeholder="Several lines"
                onChange={onChange}
                multiline
              />
            )}
          </Hold>
        </Stack>
      ),
    },
    {
      file: "src/web/ui/switch.tsx",
      show: () => (
        <Hold start={true}>
          {(checked, onChange) => <Switch checked={checked} onChange={onChange} />}
        </Hold>
      ),
    },
    {
      file: "src/web/ui/checkbox.tsx",
      show: () => (
        <Row>
          <Hold start={true}>
            {(checked, onChange) => <Checkbox checked={checked} onChange={onChange} />}
          </Hold>
          <Checkbox checked={false} disabled onChange={nothing} />
        </Row>
      ),
    },
    {
      file: "src/web/ui/meter.tsx",
      show: () => (
        <Stack>
          <Meter value={0.4} />
          <Meter value={0.8} tone="warning" />
          <Meter value={1.2} tone="error" />
        </Stack>
      ),
    },
    {
      file: "src/web/ui/disclosure.tsx",
      show: () => (
        <Stack>
          <Disclosure summary="Inline">The body mounts when opened.</Disclosure>
          <Disclosure variant="card" summary="Card" defaultExpanded>
            <div {...stylex.props(s.padded)}>A card body.</div>
          </Disclosure>
        </Stack>
      ),
    },
    {
      file: "src/web/ui/popover.tsx",
      show: () => (
        <Hold<HTMLElement | null> start={null}>
          {(anchor, setAnchor) => (
            <>
              <Button onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}>
                Open popover
              </Button>
              {anchor && (
                <Popover anchor={anchor} onClose={() => setAnchor(null)} label="Sample" width={240}>
                  <div {...stylex.props(s.padded)}>Escape or a click outside closes it.</div>
                </Popover>
              )}
            </>
          )}
        </Hold>
      ),
    },
    {
      file: "src/web/ui/menu.tsx",
      show: () => (
        <Hold<HTMLElement | null> start={null}>
          {(anchor, setAnchor) => {
            const close = () => setAnchor(null);
            return (
              <>
                <Button onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}>
                  Open menu
                </Button>
                {anchor && (
                  <Menu anchor={anchor} onClose={close} label="Sample menu">
                    <MenuItem icon="download" onSelect={close}>
                      Export
                    </MenuItem>
                    <MenuItem icon="preferences" onSelect={close} opensPage>
                      Settings
                    </MenuItem>
                    <MenuDivider />
                    <MenuItem icon="trash" tone="danger" onSelect={close}>
                      Delete
                    </MenuItem>
                  </Menu>
                )}
              </>
            );
          }}
        </Hold>
      ),
    },
    {
      file: "src/web/ui/confirm-popover.tsx",
      show: () => (
        <Hold<HTMLElement | null> start={null}>
          {(anchor, setAnchor) => (
            <>
              <Button variant="danger" onClick={(event) => setAnchor(event.currentTarget)}>
                Delete…
              </Button>
              {anchor && (
                <ConfirmPopover
                  onClose={() => setAnchor(null)}
                  request={{
                    key: "sample",
                    anchor,
                    title: "Delete “Sample”?",
                    body: "Nothing happens here: this is a sample.",
                    confirmLabel: "Delete",
                    onConfirm: nothing,
                  }}
                />
              )}
            </>
          )}
        </Hold>
      ),
    },
    { file: "src/web/ui/list-dialog.tsx", show: () => <ListDialogSample /> },
    { file: "src/web/ui/inline-popover.tsx", show: () => <InlinePopoverSample /> },
    {
      file: "src/web/ui/error-box.tsx",
      show: () => <ErrorBox>The server listens on plain HTTP.</ErrorBox>,
    },
    {
      file: "src/web/ui/inline-error.tsx",
      show: () => <InlineError>The folder does not exist.</InlineError>,
    },
    {
      file: "src/web/ui/key-hints.tsx",
      show: () => (
        <KeyHints
          hints={[
            ["⌘Enter", "answer"],
            ["Esc", "skip"],
          ]}
        />
      ),
    },
    {
      file: "src/web/ui/keycap.tsx",
      show: () => (
        <Row>
          <Keycap>1</Keycap>
          <Keycap>2</Keycap>
        </Row>
      ),
    },
    {
      file: "src/web/ui/badge.tsx",
      show: () => (
        <Row>
          <Badge>muted</Badge>
          <Badge tone="accent">accent</Badge>
          <Badge tone="success">success</Badge>
          <Badge tone="warning">warning</Badge>
          <Badge tone="error">error</Badge>
        </Row>
      ),
    },
    {
      file: "src/web/ui/dot.tsx",
      show: () => (
        <Row>
          <Dot color={theme.success} />
          <Dot color={theme.warning} hollow />
          <Dot color={theme.accent} pulse />
        </Row>
      ),
    },
    {
      file: "src/web/ui/command-line.tsx",
      show: () => <CommandLine command="botdepot attach claude" />,
    },
    {
      file: "src/web/ui/app-icon.tsx",
      hint: "Some of them. Point at one for its name.",
      wide: true,
      show: () => (
        <Row>
          {someIcons.map((name) => (
            <span key={name} title={name}>
              <AppIcon name={name} size={18} />
            </span>
          ))}
        </Row>
      ),
    },
  ],
};

function ListDialogSample() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const names = ["button.tsx", "dialog.tsx", "switch.tsx"].filter((name) => name.includes(query));
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open a list…</Button>
      {open && (
        <ListDialog
          label="Sample files"
          dialogRef={dialogRef}
          field={<TextInput label="Find a file" value={query} onChange={setQuery} />}
          footer={<KeyHints hints={[["Esc", "close"]]} />}
          onKeyDown={nothing}
          onClose={() => setOpen(false)}
        >
          {names.map((name) => (
            <div key={name}>{name}</div>
          ))}
        </ListDialog>
      )}
    </>
  );
}

function InlinePopoverSample() {
  const { open, toggle, close, rootRef, triggerRef } = useInlinePopover();
  return (
    <div ref={rootRef} {...stylex.props(s.trigger)}>
      <Button ref={triggerRef} onClick={toggle}>
        Open picker
      </Button>
      {open && (
        <InlinePopover className="sample-picker" label="Sample picker" placement="below-start" fit>
          <MenuItem icon="model" onSelect={() => close(true)}>
            Fast
          </MenuItem>
          <MenuItem icon="model" onSelect={() => close(true)}>
            Thorough
          </MenuItem>
        </InlinePopover>
      )}
    </div>
  );
}

const s = stylex.create({
  padded: { padding: space.md },
  trigger: { position: "relative", display: "inline-block" },
});
