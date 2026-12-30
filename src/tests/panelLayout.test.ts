import { describe, expect, test } from "bun:test";
import {
  allGroups,
  defaultLayout,
  flatTabs,
  loadLayout,
  MAX_GROUPS,
  moveTab,
  nodeAt,
  normalize,
  showTab,
  splitWith,
  type PanelLayout,
  type PanelNode,
} from "../ui/client/panelLayout";
import { DEFAULT_TABS } from "../ui/client/tabs";

const ALL = DEFAULT_TABS.map((t) => t.id);
// The tree as nested arrays: a group is its tabs, a split is { row | column: children }.
const tree = (n: PanelNode): unknown => (n.kind === "group" ? n.tabs : { [n.dir]: n.children.map(tree) });
const shape = (l: PanelLayout) => tree(l.root);
const side = (...without: string[]) => ALL.filter((t) => !["viewport", "emotes", ...without].includes(t));
// The default's right side is root.children[1]; its path is [1].
const SIDE = [1];

describe("panel layout", () => {
  test("the compact default has the viewport above IC options, beside one group of the rest", () => {
    const l = defaultLayout();
    expect(shape(l)).toEqual({ row: [{ column: [["viewport"], ["emotes"]] }, side()] });
    expect(allGroups(l)[2].group.active).toBe("log");
  });

  test("the old tab order seeds the first layout", () => {
    const l = loadLayout("", ["log", "emotes"]);
    expect(shape(l)).toEqual({ row: [{ column: [["viewport"], ["log"]] }, ["emotes", ...side("log")]] });
  });

  test("a broken or partial saved layout is repaired: every tab exactly once", () => {
    expect(flatTabs(loadLayout("{not json", [])).sort()).toEqual([...ALL].sort());
    const partial = loadLayout(JSON.stringify({ root: { kind: "split", dir: "row", children: [{ kind: "group", tabs: ["ooc", "ooc", "nope"] }] } }), []);
    expect(allGroups(partial)[0].group.tabs.slice(0, 1)).toEqual(["ooc"]);
    expect(flatTabs(partial).sort()).toEqual([...ALL].sort());
  });

  test("layouts saved with a fixed viewport carry over", () => {
    const g = (tabs: string[]) => ({ kind: "group", tabs, active: tabs[0], size: 1 });
    const withSide = { under: g(["emotes"]), side: { kind: "split", dir: "column", size: 1, children: [g(side("music")), g(["music"])] } };
    expect(shape(loadLayout(JSON.stringify(withSide), []))).toEqual({
      row: [{ column: [["viewport"], ["emotes"]] }, { column: [side("music"), ["music"]] }],
    });
    const withColumns = { under: g([]), columns: [{ groups: [g(["emotes", ...side("music")])], size: 1 }, { groups: [g(["music"])], size: 1 }] };
    expect(shape(loadLayout(JSON.stringify(withColumns), []))).toEqual({ row: [["viewport"], ["emotes", ...side("music")], ["music"]] });
  });

  test("moving a tab between groups shows it in the new one", () => {
    const l = moveTab(defaultLayout(), "ooc", [0, 1], 0);
    expect(allGroups(l)[1].group).toMatchObject({ tabs: ["ooc", "emotes"], active: "ooc" });
    expect(allGroups(l)[2].group.tabs).toEqual(side("ooc"));
  });

  test("the viewport is a tab like the others", () => {
    const l = moveTab(defaultLayout(), "viewport", SIDE, 0);
    expect(shape(l)).toEqual({ row: [["emotes"], ["viewport", ...side()]] });
  });

  test("reordering inside a group lands where it was dropped", () => {
    const l = moveTab(defaultLayout(), "log", SIDE, 3);
    expect(allGroups(l)[2].group.tabs.slice(0, 4)).toEqual(["ooc", "areas", "log", "music"]);
  });

  test("the Live2D tab is gone from the tab set", () => {
    expect(ALL).not.toContain("live2d");
    expect(flatTabs(defaultLayout()).sort()).toEqual([...ALL].sort());
  });

  test("a saved layout naming the removed Live2D tab is repaired without it", () => {
    const saved = { root: { kind: "group", tabs: ["live2d"], active: "live2d", size: 1 } };
    const l = loadLayout(JSON.stringify(saved), []);
    expect(flatTabs(l)).not.toContain("live2d");
    expect(flatTabs(l).sort()).toEqual([...ALL].sort());
  });

  test("splitting beside a stacked group divides only that group", () => {
    let l = splitWith(defaultLayout(), "background", SIDE, "bottom");
    expect(shape(l)).toEqual({ row: [{ column: [["viewport"], ["emotes"]] }, { column: [side("background"), ["background"]] }] });
    l = splitWith(l, "music", [1, 0], "right");
    expect(shape(l)).toEqual({
      row: [{ column: [["viewport"], ["emotes"]] }, { column: [{ row: [side("background", "music"), ["music"]] }, ["background"]] }],
    });
  });

  test("a split joins its parent when that runs the same way", () => {
    const l = splitWith(defaultLayout(), "music", SIDE, "right");
    expect(shape(l)).toEqual({ row: [{ column: [["viewport"], ["emotes"]] }, side("music"), ["music"]] });
  });

  test("a panel can go on any side of another", () => {
    expect(shape(splitWith(defaultLayout(), "music", SIDE, "left"))).toEqual({ row: [{ column: [["viewport"], ["emotes"]] }, ["music"], side("music")] });
    expect(shape(splitWith(defaultLayout(), "music", [0, 0], "top"))).toEqual({ row: [{ column: [["music"], ["viewport"], ["emotes"]] }, side("music")] });
  });

  test("the screen's edge adds a panel spanning it", () => {
    const left = splitWith(defaultLayout(), "music", [], "left");
    expect(shape(left)).toEqual({ row: [["music"], { column: [["viewport"], ["emotes"]] }, side("music")] });
    expect(shape(splitWith(defaultLayout(), "music", [], "bottom"))).toEqual({
      column: [{ row: [{ column: [["viewport"], ["emotes"]] }, side("music")] }, ["music"]],
    });
    expect(shape(splitWith(left, "viewport", [], "right"))).toEqual({ row: [["music"], ["emotes"], side("music"), ["viewport"]] });
  });

  test("an emptied group disappears and a split of one collapses", () => {
    let l = splitWith(defaultLayout(), "background", SIDE, "bottom");
    l = moveTab(l, "background", SIDE.concat(0));
    const rest = [...side("background"), "background"];
    expect(shape(l)).toEqual({ row: [{ column: [["viewport"], ["emotes"]] }, rest] });
    l = moveTab(l, "emotes", [0, 0]);
    expect(shape(l)).toEqual({ row: [["viewport", "emotes"], rest] });
  });

  test("a split nested in one running the same way merges into it", () => {
    const g = (tabs: string[]) => ({ kind: "group", tabs, active: tabs[0], size: 1 });
    const l = normalize({
      root: { kind: "split", dir: "row", size: 1, children: [{ kind: "split", dir: "row", size: 1, children: [g(["log"]), g(["ooc"])] }, g(side("log", "ooc"))] },
    } as unknown as PanelLayout);
    expect(shape(l)).toEqual({ row: [["log"], ["ooc"], [...side("log", "ooc"), "viewport", "emotes"]] });
  });

  test("there are at most eight groups, and a lone tab can't split its own group", () => {
    let l = splitWith(splitWith(defaultLayout(), "ooc", SIDE, "bottom"), "areas", [1, 0], "bottom");
    for (const tab of ["music", "players", "evidence"] as const) l = splitWith(l, tab, [1, 0], "bottom");
    expect(allGroups(l)).toHaveLength(MAX_GROUPS);
    expect(splitWith(defaultLayout(), "emotes", [0, 1], "right")).toEqual(defaultLayout());
  });

  test("showTab picks a group's tab", () => {
    expect(allGroups(showTab(defaultLayout(), "music"))[2].group.active).toBe("music");
  });

  test("a desktop browser starts with three columns: log above areas, the viewport above IC options, OOC above the rest", () => {
    const l = loadLayout("", [], "desktop");
    expect(shape(l)).toEqual({
      row: [
        { column: [["log"], ["areas", "music"]] },
        { column: [["viewport"], ["emotes"]] },
        { column: [["ooc"], ["background", "evidence", "iniswap", "players", "settings"]] },
      ],
    });
    expect(allGroups(l).map(({ group }) => group.active)).toEqual(["log", "areas", "viewport", "emotes", "ooc", "background"]);
  });

  test("the desktop default keeps the shares it was exported with", () => {
    const l = loadLayout("", [], "desktop");
    const shares = (path: number[]) => {
      const node = nodeAt(l, path);
      return node?.kind === "split" ? node.children.map((child) => child.size) : [];
    };
    expect(shares([])).toEqual([1.1348871373683043, 1.7288146737945382, 1.2696315221704904]);
    expect(shares([0])).toEqual([1.0399137001078749, 0.9600862998921251]);
    expect(shares([1])).toEqual([2.4, 1]);
    expect(shares([2])).toEqual([1.0916936353829558, 0.9083063646170442]);
  });

  test("the desktop default is already normalized, with every tab once and room to grow", () => {
    const l = loadLayout("", [], "desktop");
    expect(normalize(l)).toEqual(l);
    expect(flatTabs(l).sort()).toEqual([...ALL].sort());
    expect(allGroups(l)).toHaveLength(6);
    expect(MAX_GROUPS).toBeGreaterThan(6);
  });

  test("a panel can still be split from the desktop default", () => {
    const l = splitWith(loadLayout("", [], "desktop"), "music", [0, 1], "bottom");
    expect(allGroups(l)).toHaveLength(7);
    expect(shape(l)).toEqual({
      row: [
        { column: [["log"], ["areas"], ["music"]] },
        { column: [["viewport"], ["emotes"]] },
        { column: [["ooc"], ["background", "evidence", "iniswap", "players", "settings"]] },
      ],
    });
  });

  test("phones and tablets keep the compact default, still seeded by the old tab order", () => {
    expect(shape(loadLayout("", [], "touch"))).toEqual(shape(defaultLayout()));
    expect(shape(loadLayout("", ["log", "emotes"], "touch"))).toEqual({
      row: [{ column: [["viewport"], ["log"]] }, ["emotes", ...side("log")]],
    });
  });

  test("a layout the player saved wins over the default, on any device", () => {
    const mine = moveTab(defaultLayout(), "music", [1], 0);
    expect(loadLayout(JSON.stringify(mine), [], "desktop")).toEqual(mine);
    expect(loadLayout(JSON.stringify(mine), [], "touch")).toEqual(mine);
  });

  test("normalize keeps a valid active tab", () => {
    const l = normalize({ root: { kind: "group", tabs: ["emotes"], active: "log", size: 1 } });
    expect(allGroups(l)[0].group.active).toBe("emotes");
  });
});
