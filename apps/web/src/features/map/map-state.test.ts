import { afterEach, expect, it, vi } from "vitest";
import { clusterPoints } from "./clusters.js";
import { readMapView, storeMapView } from "./view-state.js";

afterEach(() => vi.unstubAllGlobals());

it("clusters close pins across bucket boundaries and separates distant pins", () => {
  const points = [{ x: 43, y: 1, value: "A" }, { x: 47, y: 1, value: "B" }, { x: 100, y: 1, value: "C" }];
  expect(clusterPoints(points, 44).map(group => group.map(point => point.value))).toEqual([["A", "B"], ["C"]]);
});

it("restores each map independently and ignores invalid stored view coordinates", () => {
  const values = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: values.get.bind(values), setItem: values.set.bind(values) });
  storeMapView("parent", { versionId: "evening", center: [-250, 400], zoom: 1.25 });
  storeMapView("child", { versionId: "interior" });
  expect(readMapView("parent")).toEqual({ versionId: "evening", center: [-250, 400], zoom: 1.25 });
  expect(readMapView("child")).toEqual({ versionId: "interior" });
  values.set("parent", '{"versionId":"evening","center":[2,null],"zoom":2}');
  expect(readMapView("parent")).toEqual({ versionId: "evening" });
});
