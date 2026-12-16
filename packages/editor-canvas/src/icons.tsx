import {
  memo,
  useEffect,
  useMemo,
  useRef,
  type ComponentType,
  type SVGProps,
} from "react";
import {
  animate,
  bindTrigger,
  lineIconMarkup,
  type KubaiIconData,
  type KubaiTrigger,
} from "kubai-icons/runtime";

import ActivityData from "kubai-icons/line/icons/activity";
import AlignLeftData from "kubai-icons/line/icons/align-left";
import ArrowDownData from "kubai-icons/line/icons/arrow-down";
import ArrowLeftData from "kubai-icons/line/icons/arrow-left";
import ArrowUpData from "kubai-icons/line/icons/arrow-up";
import ArrowUpRightData from "kubai-icons/line/icons/arrow-up-right";
import BellData from "kubai-icons/line/icons/bell";
import BellCheckData from "kubai-icons/line/icons/bell-check";
import BellOffData from "kubai-icons/line/icons/bell-off";
import BoldData from "kubai-icons/line/icons/bold";
import BookmarkCheckData from "kubai-icons/line/icons/bookmark-check";
import BookmarkPlusData from "kubai-icons/line/icons/bookmark-plus";
import BookmarkXData from "kubai-icons/line/icons/bookmark-x";
import CalendarData from "kubai-icons/line/icons/calendar";
import CalendarPlusData from "kubai-icons/line/icons/calendar-plus";
import CheckData from "kubai-icons/line/icons/check";
import ChevronDownData from "kubai-icons/line/icons/chevron-down";
import ChevronRightData from "kubai-icons/line/icons/chevron-right";
import SquareChevronRightData from "kubai-icons/line/icons/square-chevron-right";
import ChevronUpData from "kubai-icons/line/icons/chevron-up";
import CircleCheckData from "kubai-icons/line/icons/circle-check";
import ClockData from "kubai-icons/line/icons/clock";
import CodeData from "kubai-icons/line/icons/code";
import SquareCodeData from "kubai-icons/line/icons/square-code";
import CopyData from "kubai-icons/line/icons/copy";
import DatabaseData from "kubai-icons/line/icons/database";
import DownloadData from "kubai-icons/line/icons/download";
import MoreHorizontalData from "kubai-icons/line/icons/more-horizontal";
import ExternalLinkData from "kubai-icons/line/icons/external-link";
import EyeData from "kubai-icons/line/icons/eye";
import FileData from "kubai-icons/line/icons/file";
import FileArchiveData from "kubai-icons/line/icons/file-archive";
import FileAudioData from "kubai-icons/line/icons/file-audio";
import FileCodeData from "kubai-icons/line/icons/file-code";
import FileInputData from "kubai-icons/line/icons/file-input";
import FilePlusData from "kubai-icons/line/icons/file-plus";
import FileSpreadsheetData from "kubai-icons/line/icons/file-spreadsheet";
import FileSymlinkData from "kubai-icons/line/icons/file-symlink";
import FileTextData from "kubai-icons/line/icons/file-text";
import FileVideoData from "kubai-icons/line/icons/file-video";
import FolderData from "kubai-icons/line/icons/folder";
import FolderOpenData from "kubai-icons/line/icons/folder-open";
import HashData from "kubai-icons/line/icons/hash";
import Heading1Data from "kubai-icons/line/icons/heading-1";
import Heading2Data from "kubai-icons/line/icons/heading-2";
import Heading3Data from "kubai-icons/line/icons/heading-3";
import HighlighterData from "kubai-icons/line/icons/highlighter";
import HistoryData from "kubai-icons/line/icons/history";
import ImageData from "kubai-icons/line/icons/image";
import InboxData from "kubai-icons/line/icons/inbox";
import InfoData from "kubai-icons/line/icons/info";
import ItalicData from "kubai-icons/line/icons/italic";
import KeyRoundData from "kubai-icons/line/icons/key-round";
import LayoutGridData from "kubai-icons/line/icons/layout-grid";
import LightbulbData from "kubai-icons/line/icons/lightbulb";
import Link2Data from "kubai-icons/line/icons/link-2";
import ListData from "kubai-icons/line/icons/list";
import ListOrderedData from "kubai-icons/line/icons/list-ordered";
import ListTodoData from "kubai-icons/line/icons/list-todo";
import LoaderCircleData from "kubai-icons/line/icons/loader-circle";
import MaximizeData from "kubai-icons/line/icons/maximize";
import MessageSquareWarningData from "kubai-icons/line/icons/message-square-warning";
import MinusData from "kubai-icons/line/icons/minus";
import MonitorData from "kubai-icons/line/icons/monitor";
import MoonData from "kubai-icons/line/icons/moon";
import OctagonAlertData from "kubai-icons/line/icons/octagon-alert";
import PanelLeftCloseData from "kubai-icons/line/icons/panel-left-close";
import PanelLeftOpenData from "kubai-icons/line/icons/panel-left-open";
import PaperclipData from "kubai-icons/line/icons/paperclip";
import PencilData from "kubai-icons/line/icons/pencil";
import PlusData from "kubai-icons/line/icons/plus";
import PrinterData from "kubai-icons/line/icons/printer";
import QrCodeData from "kubai-icons/line/icons/qr-code";
import SyncData from "kubai-icons/line/icons/sync";
import RotateCcwData from "kubai-icons/line/icons/rotate-ccw";
import SearchData from "kubai-icons/line/icons/search";
import SettingsData from "kubai-icons/line/icons/settings";
import ShieldCheckData from "kubai-icons/line/icons/shield-check";
import ShuffleData from "kubai-icons/line/icons/shuffle";
import SigmaData from "kubai-icons/line/icons/sigma";
import SlidersData from "kubai-icons/line/icons/sliders";
import StarData from "kubai-icons/line/icons/star";
import StrikethroughData from "kubai-icons/line/icons/strikethrough";
import SunData from "kubai-icons/line/icons/sun";
import TableData from "kubai-icons/line/icons/table";
import TableOfContentsData from "kubai-icons/line/icons/table-of-contents";
import TagsData from "kubai-icons/line/icons/tags";
import TextQuoteData from "kubai-icons/line/icons/text-quote";
import ToggleLeftData from "kubai-icons/line/icons/toggle-left";
import TrashData from "kubai-icons/line/icons/trash";
import TriangleAlertData from "kubai-icons/line/icons/triangle-alert";
import TypeData from "kubai-icons/line/icons/type";
import WorkflowData from "kubai-icons/line/icons/workflow";
import XData from "kubai-icons/line/icons/x";

export interface QuietIconProps extends Omit<SVGProps<SVGSVGElement>, "ref"> {
  size?: number | string;
  strokeWidth?: number | string;
  color?: string;
  trigger?: KubaiTrigger;
}

export type QuietIcon = ComponentType<QuietIconProps>;

const innerMarkupCache = new Map<string, string>();

function getInnerMarkup(
  icon: KubaiIconData,
  strokeWidth: number,
  filled: boolean
): string {
  const variant = filled ? "fill" : "outline";
  const key = `${icon.name}|${strokeWidth}|${variant}`;
  const cached = innerMarkupCache.get(key);
  if (cached !== undefined) return cached;

  const inner = lineIconMarkup(icon, { strokeWidth, variant });
  innerMarkupCache.set(key, inner);
  return inner;
}

function createKubaiIcon(icon: KubaiIconData, displayName: string): QuietIcon {
  const Component = memo(function KubaiLineIcon({
    size = 16,
    strokeWidth = 1.75,
    color = "currentColor",
    fill,
    className,
    trigger = "parent",
    "aria-hidden": ariaHidden = true,
    ...rest
  }: QuietIconProps) {
    const svgRef = useRef<SVGSVGElement | null>(null);
    const numericStroke =
      typeof strokeWidth === "number" ? strokeWidth : Number(strokeWidth) || 1.75;
    const filled = Boolean(fill && fill !== "none");

    const innerHtml = useMemo(
      () => getInnerMarkup(icon, numericStroke, filled),
      [numericStroke, filled]
    );

    useEffect(() => {
      const svg = svgRef.current;
      if (!svg || trigger === "none") return;
      // Guard Web Animations API for test environments (e.g. HappyDOM).
      if (typeof svg.animate !== "function") return;

      try {
        const controller = animate(svg, icon, { variant: filled ? "fill" : "outline" });
        const target =
          trigger === "parent"
            ? (svg.closest("button, a, [role='button'], [role='menuitem'], [role='option']") ??
                svg.parentElement ??
                svg)
            : svg;
        const unbind = bindTrigger(target, controller, icon);
        return () => {
          unbind();
        };
      } catch {
        return;
      }
    }, [trigger, filled]);

    const cls = className
      ? `kubai-icon kubai-line kubai-icon-${icon.name} ${className}`
      : `kubai-icon kubai-line kubai-icon-${icon.name}`;

    return (
      <svg
        ref={svgRef}
        xmlns="http://www.w3.org/2000/svg"
        viewBox={icon.viewBox || "0 0 24 24"}
        width={size}
        height={size}
        fill="none"
        overflow="visible"
        className={cls}
        style={color !== "currentColor" ? { color, ...rest.style } : rest.style}
        aria-hidden={ariaHidden}
        {...rest}
        dangerouslySetInnerHTML={{ __html: innerHtml }}
      />
    );
  });

  Component.displayName = displayName;
  return Component;
}

export const Activity = createKubaiIcon(ActivityData, "Activity");
export const AlignLeft = createKubaiIcon(AlignLeftData, "AlignLeft");
export const ArrowDown = createKubaiIcon(ArrowDownData, "ArrowDown");
export const ArrowLeft = createKubaiIcon(ArrowLeftData, "ArrowLeft");
export const ArrowUp = createKubaiIcon(ArrowUpData, "ArrowUp");
export const ArrowUpRight = createKubaiIcon(ArrowUpRightData, "ArrowUpRight");
export const Bell = createKubaiIcon(BellData, "Bell");
export const BellCheck = createKubaiIcon(BellCheckData, "BellCheck");
export const BellOff = createKubaiIcon(BellOffData, "BellOff");
export const Bold = createKubaiIcon(BoldData, "Bold");
export const BookmarkCheck = createKubaiIcon(BookmarkCheckData, "BookmarkCheck");
export const BookmarkPlus = createKubaiIcon(BookmarkPlusData, "BookmarkPlus");
export const BookmarkX = createKubaiIcon(BookmarkXData, "BookmarkX");
export const Calendar = createKubaiIcon(CalendarData, "Calendar");
export const CalendarPlus = createKubaiIcon(CalendarPlusData, "CalendarPlus");
export const Check = createKubaiIcon(CheckData, "Check");
export const ChevronDown = createKubaiIcon(ChevronDownData, "ChevronDown");
export const ChevronRight = createKubaiIcon(ChevronRightData, "ChevronRight");
export const ChevronRightSquare = createKubaiIcon(SquareChevronRightData, "ChevronRightSquare");
export const ChevronUp = createKubaiIcon(ChevronUpData, "ChevronUp");
export const CircleCheck = createKubaiIcon(CircleCheckData, "CircleCheck");
export const Clock = createKubaiIcon(ClockData, "Clock");
export const Code = createKubaiIcon(CodeData, "Code");
export const Code2 = createKubaiIcon(SquareCodeData, "Code2");
export const Copy = createKubaiIcon(CopyData, "Copy");
export const Database = createKubaiIcon(DatabaseData, "Database");
export const Download = createKubaiIcon(DownloadData, "Download");
export const Ellipsis = createKubaiIcon(MoreHorizontalData, "Ellipsis");
export const ExternalLink = createKubaiIcon(ExternalLinkData, "ExternalLink");
export const Eye = createKubaiIcon(EyeData, "Eye");
export const File = createKubaiIcon(FileData, "File");
export const FileArchive = createKubaiIcon(FileArchiveData, "FileArchive");
export const FileAudio = createKubaiIcon(FileAudioData, "FileAudio");
export const FileCode2 = createKubaiIcon(FileCodeData, "FileCode2");
export const FileInput = createKubaiIcon(FileInputData, "FileInput");
export const FilePlus2 = createKubaiIcon(FilePlusData, "FilePlus2");
export const FileSpreadsheet = createKubaiIcon(FileSpreadsheetData, "FileSpreadsheet");
export const FileSymlink = createKubaiIcon(FileSymlinkData, "FileSymlink");
export const FileText = createKubaiIcon(FileTextData, "FileText");
export const FileVideo = createKubaiIcon(FileVideoData, "FileVideo");
export const Folder = createKubaiIcon(FolderData, "Folder");
export const FolderOpen = createKubaiIcon(FolderOpenData, "FolderOpen");
export const Hash = createKubaiIcon(HashData, "Hash");
export const Heading1 = createKubaiIcon(Heading1Data, "Heading1");
export const Heading2 = createKubaiIcon(Heading2Data, "Heading2");
export const Heading3 = createKubaiIcon(Heading3Data, "Heading3");
export const Highlighter = createKubaiIcon(HighlighterData, "Highlighter");
export const History = createKubaiIcon(HistoryData, "History");
export const Image = createKubaiIcon(ImageData, "Image");
export const Inbox = createKubaiIcon(InboxData, "Inbox");
export const Info = createKubaiIcon(InfoData, "Info");
export const Italic = createKubaiIcon(ItalicData, "Italic");
export const KeyRound = createKubaiIcon(KeyRoundData, "KeyRound");
export const LayoutGrid = createKubaiIcon(LayoutGridData, "LayoutGrid");
export const Lightbulb = createKubaiIcon(LightbulbData, "Lightbulb");
export const Link2 = createKubaiIcon(Link2Data, "Link2");
export const List = createKubaiIcon(ListData, "List");
export const ListOrdered = createKubaiIcon(ListOrderedData, "ListOrdered");
export const ListTodo = createKubaiIcon(ListTodoData, "ListTodo");
export const LoaderCircle = createKubaiIcon(LoaderCircleData, "LoaderCircle");
export const Maximize2 = createKubaiIcon(MaximizeData, "Maximize2");
export const MessageSquareWarning = createKubaiIcon(
  MessageSquareWarningData,
  "MessageSquareWarning"
);
export const Minus = createKubaiIcon(MinusData, "Minus");
export const Monitor = createKubaiIcon(MonitorData, "Monitor");
export const Moon = createKubaiIcon(MoonData, "Moon");
export const OctagonAlert = createKubaiIcon(OctagonAlertData, "OctagonAlert");
export const PanelLeftClose = createKubaiIcon(PanelLeftCloseData, "PanelLeftClose");
export const PanelLeftOpen = createKubaiIcon(PanelLeftOpenData, "PanelLeftOpen");
export const Paperclip = createKubaiIcon(PaperclipData, "Paperclip");
export const Pencil = createKubaiIcon(PencilData, "Pencil");
export const Plus = createKubaiIcon(PlusData, "Plus");
export const Printer = createKubaiIcon(PrinterData, "Printer");
export const QrCode = createKubaiIcon(QrCodeData, "QrCode");
export const RefreshCw = createKubaiIcon(SyncData, "RefreshCw");
export const RotateCcw = createKubaiIcon(RotateCcwData, "RotateCcw");
export const Search = createKubaiIcon(SearchData, "Search");
export const Settings = createKubaiIcon(SettingsData, "Settings");
export const ShieldCheck = createKubaiIcon(ShieldCheckData, "ShieldCheck");
export const Shuffle = createKubaiIcon(ShuffleData, "Shuffle");
export const Sigma = createKubaiIcon(SigmaData, "Sigma");
export const SlidersHorizontal = createKubaiIcon(SlidersData, "SlidersHorizontal");
export const Star = createKubaiIcon(StarData, "Star");
export const Strikethrough = createKubaiIcon(StrikethroughData, "Strikethrough");
export const Sun = createKubaiIcon(SunData, "Sun");
export const Table = createKubaiIcon(TableData, "Table");
export const Table2 = createKubaiIcon(TableData, "Table2");
export const TableProperties = createKubaiIcon(TableOfContentsData, "TableProperties");
export const Tags = createKubaiIcon(TagsData, "Tags");
export const TextQuote = createKubaiIcon(TextQuoteData, "TextQuote");
export const ToggleLeft = createKubaiIcon(ToggleLeftData, "ToggleLeft");
export const Trash2 = createKubaiIcon(TrashData, "Trash2");
export const TriangleAlert = createKubaiIcon(TriangleAlertData, "TriangleAlert");
export const Type = createKubaiIcon(TypeData, "Type");
export const Workflow = createKubaiIcon(WorkflowData, "Workflow");
export const X = createKubaiIcon(XData, "X");
