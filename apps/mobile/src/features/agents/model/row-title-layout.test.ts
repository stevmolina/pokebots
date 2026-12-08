import { describe, expect, it } from "vitest";
import { FOLDER_LABEL_MIN_WIDTH, rowTitleLayout } from "./row-title-layout";

// The calm line: a 12 pt gap, three gaps with the label, two without (it keeps its spacer).
const CALM = { gap: 12, gapsWithLabel: 3, gapsWithoutLabel: 2 };

describe("rowTitleLayout", () => {
  it("shows the full name and label when both fit", () => {
    expect(rowTitleLayout({ row: 300, name: 100, trailing: 40 }, CALM)).toEqual({
      showLabel: true,
      nameMaxWidth: null,
      labelMaxWidth: 300 - 100 - 40 - 3 * 12,
    });
  });

  it("cuts the label first and never the name for it", () => {
    const layout = rowTitleLayout({ row: 300, name: 150, trailing: 40 }, CALM);
    expect(layout.showLabel).toBe(true);
    expect(layout.nameMaxWidth).toBeNull();
    expect(layout.labelMaxWidth).toBe(300 - 150 - 40 - 3 * 12);
  });

  it("hides the label below a useful width instead of showing a few letters", () => {
    const room = FOLDER_LABEL_MIN_WIDTH - 0.5;
    const layout = rowTitleLayout({ row: 300, name: 300 - 40 - 3 * 12 - room, trailing: 40 }, CALM);
    expect(layout.showLabel).toBe(false);
    expect(layout.labelMaxWidth).toBeNull();
    expect(layout.nameMaxWidth).toBeNull();
  });

  it("keeps the label at exactly the useful width", () => {
    const layout = rowTitleLayout({ row: 300, name: 300 - 40 - 3 * 12 - FOLDER_LABEL_MIN_WIDTH, trailing: 40 }, CALM);
    expect(layout.showLabel).toBe(true);
    expect(layout.labelMaxWidth).toBe(FOLDER_LABEL_MIN_WIDTH);
  });

  it("cuts the name only when it alone is longer than the line", () => {
    const layout = rowTitleLayout({ row: 300, name: 280, trailing: 40 }, CALM);
    expect(layout.showLabel).toBe(false);
    expect(layout.nameMaxWidth).toBe(300 - 40 - 2 * 12);
  });

  it("counts the gaps of the classic line, which adds its spacer with the label", () => {
    const gaps = { gap: 8, gapsWithLabel: 3, gapsWithoutLabel: 1 };
    expect(rowTitleLayout({ row: 300, name: 100, trailing: 40 }, gaps).labelMaxWidth).toBe(300 - 100 - 40 - 3 * 8);
    expect(rowTitleLayout({ row: 300, name: 280, trailing: 40 }, gaps).nameMaxWidth).toBe(300 - 40 - 8);
  });
});
