/** Script of an exported page: the hover crosshair of its charts. */
import { attachChartHover } from "../../views/diagram/chart-hover.ts";
import { eachDiagram } from "./page-diagrams.ts";

eachDiagram("chart", (_host, root, { charts }) => attachChartHover(root, charts));
