/** Script of an exported page: the hover crosshair of its charts. */
import { attachChartHover } from "../../ui/diagram/chart-hover.ts";
import { eachDiagram } from "./page-diagrams.ts";

eachDiagram("chart", (_host, root, { charts }) => attachChartHover(root, charts));
