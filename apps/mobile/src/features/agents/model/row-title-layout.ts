/** A folder label narrower than this hides instead of showing a few letters and "...". */
export const FOLDER_LABEL_MIN_WIDTH = 40;

export interface RowTitleWidths {
  /** The full width of the title line. */
  row: number;
  /** The full width of the bot name, uncut. */
  name: number;
  /** The full width of the time at the end of the line. */
  trailing: number;
}

export interface RowTitleLayout {
  /** Whether the folder label shows beside the name. */
  showLabel: boolean;
  /** The cap for the name, or null when the full name fits. */
  nameMaxWidth: number | null;
  /** The cap for the label, or null when the label hides. */
  labelMaxWidth: number | null;
}

/**
 * The title line of a lane row: the bot name first, then its folder label, then the time. The
 * name never shrinks for the label: the label takes only what is left after the full name and
 * the time, and hides below a useful width. The name cuts only when it alone is longer than
 * the line.
 */
export function rowTitleLayout(
  widths: RowTitleWidths,
  {
    gap,
    gapsWithLabel,
    gapsWithoutLabel,
    minLabelWidth = FOLDER_LABEL_MIN_WIDTH,
  }: {
    /** The gap between the items of the line. */
    gap: number;
    /** How many gaps the line has with the label (the classic line adds its spacer with it). */
    gapsWithLabel: number;
    /** How many gaps the line has when the label hides (the calm line keeps its spacer). */
    gapsWithoutLabel: number;
    /** The narrowest useful label. */
    minLabelWidth?: number;
  },
): RowTitleLayout {
  const { row, name, trailing } = widths;
  const nameCap = row - trailing - gapsWithoutLabel * gap;
  const labelRoom = row - name - trailing - gapsWithLabel * gap;
  if (labelRoom >= minLabelWidth) return { showLabel: true, nameMaxWidth: null, labelMaxWidth: labelRoom };
  return { showLabel: false, nameMaxWidth: name > nameCap ? nameCap : null, labelMaxWidth: null };
}
