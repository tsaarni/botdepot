/** The icons the app's own controls use, by name. */

import ArrowDown from "~icons/lucide/arrow-down";
import MessageReceived from "~icons/lucide/arrow-down-left";
import Back from "~icons/lucide/arrow-left";
import Forward from "~icons/lucide/arrow-right";
import Move from "~icons/lucide/arrow-right-left";
import Send from "~icons/lucide/arrow-up";
import MessageSent from "~icons/lucide/arrow-up-right";
import Bot from "~icons/lucide/bot";
import Think from "~icons/lucide/brain";
import Bug from "~icons/lucide/bug";
import Check from "~icons/lucide/check";
import Down from "~icons/lucide/chevron-down";
import Previous from "~icons/lucide/chevron-left";
import Next from "~icons/lucide/chevron-right";
import Up from "~icons/lucide/chevron-up";
import CollapseAll from "~icons/lucide/chevrons-down-up";
import ExpandAll from "~icons/lucide/chevrons-up-down";
import Todo from "~icons/lucide/circle";
import Done from "~icons/lucide/circle-check";
import Pending from "~icons/lucide/circle-dashed";
import Active from "~icons/lucide/circle-dot";
import Input from "~icons/lucide/circle-help";
import Question from "~icons/lucide/circle-help";
import Failed from "~icons/lucide/circle-x";
import Clock from "~icons/lucide/clock";
import Cost from "~icons/lucide/coins";
import Copy from "~icons/lucide/copy";
import Steer from "~icons/lucide/corner-down-right";
import Download from "~icons/lucide/download";
import More from "~icons/lucide/ellipsis";
import External from "~icons/lucide/external-link";
import Feather from "~icons/lucide/feather";
import File from "~icons/lucide/file";
import FileCode from "~icons/lucide/file-code";
import Page from "~icons/lucide/file-text";
import Folder from "~icons/lucide/folder";
import Walkthrough from "~icons/lucide/footprints";
import Gauge from "~icons/lucide/gauge";
import Branch from "~icons/lucide/git-branch";
import Commit from "~icons/lucide/git-commit-horizontal";
import Compare from "~icons/lucide/git-compare";
import Globe from "~icons/lucide/globe";
import Grip from "~icons/lucide/grip-vertical";
import Note from "~icons/lucide/info";
import Tip from "~icons/lucide/lightbulb";
import Prompts from "~icons/lucide/list";
import Plan from "~icons/lucide/list-checks";
import StepsShown from "~icons/lucide/list-chevrons-down-up";
import StepsFolded from "~icons/lucide/list-chevrons-up-down";
import Queue from "~icons/lucide/list-plus";
import StepsTree from "~icons/lucide/list-tree";
import Running from "~icons/lucide/loader-circle";
import Locked from "~icons/lucide/lock";
import Maximize from "~icons/lucide/maximize-2";
import PeerMessage from "~icons/lucide/message-circle";
import Quote from "~icons/lucide/message-square-quote";
import Important from "~icons/lucide/message-square-warning";
import Minimize from "~icons/lucide/minimize-2";
import System from "~icons/lucide/monitor";
import Dark from "~icons/lucide/moon";
import Caution from "~icons/lucide/octagon-alert";
import Sessions from "~icons/lucide/panel-left";
import SessionsClose from "~icons/lucide/panel-left-close";
import Attach from "~icons/lucide/paperclip";
import Edit from "~icons/lucide/pencil";
import Pin from "~icons/lucide/pin";
import Launch from "~icons/lucide/play";
import Plug from "~icons/lucide/plug";
import Add from "~icons/lucide/plus";
import Terminate from "~icons/lucide/power";
import Refresh from "~icons/lucide/refresh-cw";
import Rewind from "~icons/lucide/rotate-ccw";
import Search from "~icons/lucide/search";
import Preferences from "~icons/lucide/settings";
import Shapes from "~icons/lucide/shapes";
import Mode from "~icons/lucide/shield";
import AutoApproved from "~icons/lucide/shield-check";
import Permission from "~icons/lucide/shield-question";
import Settings from "~icons/lucide/sliders-horizontal";
import Model from "~icons/lucide/sparkles";
import Stop from "~icons/lucide/square";
import TaskOpen from "~icons/lucide/square";
import TaskDone from "~icons/lucide/square-check";
import Terminal from "~icons/lucide/square-terminal";
import Light from "~icons/lucide/sun";
import Trash from "~icons/lucide/trash-2";
import Warning from "~icons/lucide/triangle-alert";
import Return from "~icons/lucide/undo-2";
import Team from "~icons/lucide/users";
import Offline from "~icons/lucide/wifi-off";
import Wrap from "~icons/lucide/wrap-text";
import Tool from "~icons/lucide/wrench";
import Close from "~icons/lucide/x";
import { Icon } from "./icon.tsx";

/** The web app's own interface icons, from Lucide, by name. */
const appIcons = {
  active: Active,
  add: Add,
  arrowDown: ArrowDown,
  arrowUp: Send,
  attach: Attach,
  autoApproved: AutoApproved,
  bot: Bot,
  messageReceived: MessageReceived,
  messageSent: MessageSent,
  branch: Branch,
  caution: Caution,
  check: Check,
  clock: Clock,
  close: Close,
  commit: Commit,
  compare: Compare,
  collapseAll: CollapseAll,
  copy: Copy,
  cost: Cost,
  dark: Dark,
  done: Done,
  down: Down,
  download: Download,
  edit: Edit,
  expandAll: ExpandAll,
  external: External,
  failed: Failed,
  bug: Bug,
  feather: Feather,
  file: File,
  question: Question,
  fileCode: FileCode,
  folder: Folder,
  gauge: Gauge,
  globe: Globe,
  grip: Grip,
  important: Important,
  input: Input,
  launch: Launch,
  light: Light,
  locked: Locked,
  maximize: Maximize,
  minimize: Minimize,
  mode: Mode,
  model: Model,
  more: More,
  move: Move,
  next: Next,
  back: Back,
  forward: Forward,
  note: Note,
  offline: Offline,
  page: Page,
  pending: Pending,
  permission: Permission,
  peerMessage: PeerMessage,
  pin: Pin,
  plan: Plan,
  preferences: Preferences,
  plug: Plug,
  previous: Previous,
  prompts: Prompts,
  queue: Queue,
  quote: Quote,
  steer: Steer,
  stepsFolded: StepsFolded,
  stepsShown: StepsShown,
  stepsTree: StepsTree,
  refresh: Refresh,
  return: Return,
  rewind: Rewind,
  running: Running,
  search: Search,
  send: Send,
  sessions: Sessions,
  sessionsClose: SessionsClose,
  settings: Settings,
  shapes: Shapes,
  stop: Stop,
  taskDone: TaskDone,
  taskOpen: TaskOpen,
  system: System,
  team: Team,
  terminal: Terminal,
  think: Think,
  tip: Tip,
  todo: Todo,
  terminate: Terminate,
  tool: Tool,
  trash: Trash,
  up: Up,
  walkthrough: Walkthrough,
  warning: Warning,
  wrap: Wrap,
};

/** The name of an icon the app's controls use. */
export type AppIconName = keyof typeof appIcons;

/** One of the app's icons, by name. Interface icons are 14 px in controls and 16 px in headers. */
export function AppIcon({ name, size = 14 }: { name: AppIconName; size?: number }) {
  return <Icon icon={appIcons[name]} size={size} />;
}
