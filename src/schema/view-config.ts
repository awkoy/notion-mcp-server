import { z } from "zod";

export const VIEW_TYPES = [
  "table",
  "board",
  "list",
  "calendar",
  "timeline",
  "gallery",
  "form",
  "chart",
  "map",
  "dashboard",
] as const;

export const VIEW_PROPERTY_CONFIG_SCHEMA = z.looseObject({
  property_id: z.string().min(1).describe("Property ID (or 'title')."),
  visible: z.boolean().optional(),
  width: z.number().min(0).optional(),
  wrap: z.boolean().optional(),
  status_show_as: z.enum(["select", "checkbox"]).optional(),
  card_property_width_mode: z.enum(["full_line", "inline"]).optional(),
  date_format: z
    .enum(["full", "short", "month_day_year", "day_month_year", "year_month_day", "relative"])
    .optional(),
  time_format: z.enum(["12_hour", "24_hour", "hidden"]).optional(),
});

export const GROUP_SORT_SCHEMA = z.looseObject({
  type: z.enum(["manual", "ascending", "descending"]),
});

const FORMULA_SUB_GROUP_BY_SCHEMA = z.discriminatedUnion("type", [
  z.looseObject({
    type: z.literal("date"),
    group_by: z.enum(["relative", "day", "week", "month", "year"]),
    sort: GROUP_SORT_SCHEMA,
    start_day_of_week: z.union([z.literal(0), z.literal(1)]).optional(),
  }),
  z.looseObject({
    type: z.literal("text"),
    group_by: z.enum(["exact", "alphabet_prefix"]),
    sort: GROUP_SORT_SCHEMA,
  }),
  z.looseObject({
    type: z.literal("number"),
    sort: GROUP_SORT_SCHEMA,
    range_start: z.number().optional(),
    range_end: z.number().optional(),
    range_size: z.number().min(0).optional(),
  }),
  z.looseObject({
    type: z.literal("checkbox"),
    sort: GROUP_SORT_SCHEMA,
  }),
]);

export const GROUP_BY_CONFIG_SCHEMA = z.discriminatedUnion("type", [
  z.looseObject({
    type: z.enum(["select", "multi_select"]),
    property_id: z.string().min(1),
    sort: GROUP_SORT_SCHEMA,
    hide_empty_groups: z.boolean().optional(),
  }),
  z.looseObject({
    type: z.literal("status"),
    property_id: z.string().min(1),
    group_by: z.enum(["group", "option"]),
    sort: GROUP_SORT_SCHEMA,
    hide_empty_groups: z.boolean().optional(),
  }),
  z.looseObject({
    type: z.enum(["person", "created_by", "last_edited_by"]),
    property_id: z.string().min(1),
    sort: GROUP_SORT_SCHEMA,
    hide_empty_groups: z.boolean().optional(),
  }),
  z.looseObject({
    type: z.literal("relation"),
    property_id: z.string().min(1),
    sort: GROUP_SORT_SCHEMA,
    hide_empty_groups: z.boolean().optional(),
  }),
  z.looseObject({
    type: z.enum(["date", "created_time", "last_edited_time"]),
    property_id: z.string().min(1),
    group_by: z.enum(["relative", "day", "week", "month", "year"]),
    sort: GROUP_SORT_SCHEMA,
    hide_empty_groups: z.boolean().optional(),
    start_day_of_week: z.union([z.literal(0), z.literal(1)]).optional(),
  }),
  z.looseObject({
    type: z.enum(["text", "title", "url", "email", "phone_number"]),
    property_id: z.string().min(1),
    group_by: z.enum(["exact", "alphabet_prefix"]),
    sort: GROUP_SORT_SCHEMA,
    hide_empty_groups: z.boolean().optional(),
  }),
  z.looseObject({
    type: z.literal("number"),
    property_id: z.string().min(1),
    sort: GROUP_SORT_SCHEMA,
    hide_empty_groups: z.boolean().optional(),
    range_start: z.number().optional(),
    range_end: z.number().optional(),
    range_size: z.number().min(0).optional(),
  }),
  z.looseObject({
    type: z.literal("checkbox"),
    property_id: z.string().min(1),
    sort: GROUP_SORT_SCHEMA,
    hide_empty_groups: z.boolean().optional(),
  }),
  z.looseObject({
    type: z.literal("formula"),
    property_id: z.string().min(1),
    group_by: FORMULA_SUB_GROUP_BY_SCHEMA,
    hide_empty_groups: z.boolean().optional(),
  }),
]);

export const COVER_CONFIG_SCHEMA = z.looseObject({
  type: z.enum(["page_cover", "page_content", "property"]),
  property_id: z.string().optional(),
});

export const SUBTASK_CONFIG_SCHEMA = z.looseObject({
  property_id: z.string().optional(),
  display_mode: z.enum(["show", "hidden", "flattened", "disabled"]).optional(),
  filter_scope: z.enum(["parents", "parents_and_subitems", "subitems"]).optional(),
  toggle_column_id: z.string().optional(),
});

const STRICT_CHART_SORT_SCHEMA = GROUP_SORT_SCHEMA.strict();
const STRICT_CHART_FORMULA_SCHEMA = z.union(
  FORMULA_SUB_GROUP_BY_SCHEMA.options.map((option) =>
    option.strict().extend({ sort: STRICT_CHART_SORT_SCHEMA }))
);
const STRICT_CHART_GROUP_BY_SCHEMA = z.union(
  GROUP_BY_CONFIG_SCHEMA.options.map((option) =>
    "sort" in option.shape
      ? option.strict().extend({ sort: STRICT_CHART_SORT_SCHEMA })
      : option.strict().extend({ group_by: STRICT_CHART_FORMULA_SCHEMA }))
);
export const CHART_AGGREGATORS = [
  "count",
  "count_values",
  "sum",
  "average",
  "median",
  "min",
  "max",
  "range",
  "unique",
  "empty",
  "not_empty",
  "percent_empty",
  "percent_not_empty",
  "checked",
  "unchecked",
  "percent_checked",
  "percent_unchecked",
  "earliest_date",
  "latest_date",
  "date_range",
] as const;

export const CHART_REFERENCE_LINE_COLORS = [
  "gray",
  "lightgray",
  "brown",
  "yellow",
  "orange",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
] as const;

export const CHART_AGGREGATION_SCHEMA = z.strictObject({
  aggregator: z.enum(CHART_AGGREGATORS).describe("Metric aggregator function."),
  property_id: z.string().min(1).optional().describe("Property ID for property-level aggregators."),
});

export const CHART_REFERENCE_LINE_SCHEMA = z.strictObject({
  value: z.number(),
  label: z.string(),
  color: z.enum(CHART_REFERENCE_LINE_COLORS),
  dash_style: z.enum(["solid", "dash"]),
  id: z.string().optional(),
});

export const CHART_TYPES = ["column", "bar", "line", "donut", "number"] as const;
export const CHART_COLOR_THEMES = [
  "gray",
  "blue",
  "yellow",
  "green",
  "purple",
  "teal",
  "orange",
  "pink",
  "red",
  "auto",
  "colorful",
] as const;
export const VIEW_HEIGHTS = ["small", "medium", "large", "extra_large"] as const;

export const TABLE_VIEW_CONFIG_SCHEMA = z.looseObject({
  type: z.literal("table"),
  properties: z.array(VIEW_PROPERTY_CONFIG_SCHEMA).max(100).nullable().optional(),
  group_by: GROUP_BY_CONFIG_SCHEMA.nullable().optional(),
  subtasks: SUBTASK_CONFIG_SCHEMA.nullable().optional(),
  wrap_cells: z.boolean().optional(),
  frozen_column_index: z.number().int().min(-1).optional(),
  show_vertical_lines: z.boolean().optional(),
});

export const BOARD_VIEW_CONFIG_SCHEMA = z.looseObject({
  type: z.literal("board"),
  group_by: GROUP_BY_CONFIG_SCHEMA,
  sub_group_by: GROUP_BY_CONFIG_SCHEMA.nullable().optional(),
  properties: z.array(VIEW_PROPERTY_CONFIG_SCHEMA).max(100).nullable().optional(),
  cover: COVER_CONFIG_SCHEMA.nullable().optional(),
  cover_size: z.enum(["small", "medium", "large"]).nullable().optional(),
  cover_aspect: z.enum(["contain", "cover"]).nullable().optional(),
  card_layout: z.enum(["list", "compact"]).nullable().optional(),
});

export const CALENDAR_VIEW_CONFIG_SCHEMA = z.looseObject({
  type: z.literal("calendar"),
  date_property_id: z.string().min(1),
  properties: z.array(VIEW_PROPERTY_CONFIG_SCHEMA).max(100).nullable().optional(),
  view_range: z.enum(["week", "month"]).nullable().optional(),
  show_weekends: z.boolean().nullable().optional(),
});

export const TIMELINE_VIEW_CONFIG_SCHEMA = z.looseObject({
  type: z.literal("timeline"),
  date_property_id: z.string().min(1),
  end_date_property_id: z.string().min(1).nullable().optional(),
  properties: z.array(VIEW_PROPERTY_CONFIG_SCHEMA).max(100).nullable().optional(),
  show_table: z.boolean().nullable().optional(),
  table_properties: z.array(VIEW_PROPERTY_CONFIG_SCHEMA).max(100).nullable().optional(),
  preference: z
    .looseObject({
      zoom_level: z.enum([
        "hours",
        "day",
        "week",
        "bi_week",
        "month",
        "quarter",
        "year",
        "5_years",
      ]),
      center_timestamp: z.number().optional(),
    })
    .nullable()
    .optional(),
  arrows_by: z.looseObject({ property_id: z.string().nullable().optional() }).nullable().optional(),
  color_by: z.boolean().nullable().optional(),
});

export const GALLERY_VIEW_CONFIG_SCHEMA = z.looseObject({
  type: z.literal("gallery"),
  properties: z.array(VIEW_PROPERTY_CONFIG_SCHEMA).max(100).nullable().optional(),
  cover: COVER_CONFIG_SCHEMA.nullable().optional(),
  cover_size: z.enum(["small", "medium", "large"]).nullable().optional(),
  cover_aspect: z.enum(["contain", "cover"]).nullable().optional(),
  card_layout: z.enum(["list", "compact"]).nullable().optional(),
});

export const LIST_VIEW_CONFIG_SCHEMA = z.looseObject({
  type: z.literal("list"),
  properties: z.array(VIEW_PROPERTY_CONFIG_SCHEMA).max(100).nullable().optional(),
});

export const MAP_VIEW_CONFIG_SCHEMA = z.looseObject({
  type: z.literal("map"),
  height: z.enum(VIEW_HEIGHTS).nullable().optional(),
  map_by: z.string().min(1).nullable().optional(),
  properties: z.array(VIEW_PROPERTY_CONFIG_SCHEMA).max(100).nullable().optional(),
});

export const FORM_VIEW_CONFIG_SCHEMA = z.looseObject({
  type: z.literal("form"),
  is_form_closed: z.boolean().nullable().optional(),
  anonymous_submissions: z.boolean().nullable().optional(),
  submission_permissions: z
    .enum(["none", "comment_only", "reader", "read_and_write", "editor"])
    .nullable()
    .optional(),
});

export const CHART_VIEW_CONFIG_SCHEMA = z
  .strictObject({
    type: z.literal("chart"),
    chart_type: z.enum(CHART_TYPES),
    x_axis: STRICT_CHART_GROUP_BY_SCHEMA.nullable().optional(),
    y_axis: CHART_AGGREGATION_SCHEMA.nullable().optional(),
    x_axis_property_id: z.string().nullable().optional(),
    y_axis_property_id: z.string().nullable().optional(),
    value: CHART_AGGREGATION_SCHEMA.nullable().optional(),
    sort: z
      .enum(["manual", "x_ascending", "x_descending", "y_ascending", "y_descending"])
      .nullable()
      .optional(),
    color_theme: z.enum(CHART_COLOR_THEMES).nullable().optional(),
    height: z.enum(VIEW_HEIGHTS).nullable().optional(),
    hide_empty_groups: z.boolean().nullable().optional(),
    legend_position: z.enum(["off", "bottom", "side"]).nullable().optional(),
    show_data_labels: z.boolean().nullable().optional(),
    axis_labels: z.enum(["none", "x_axis", "y_axis", "both"]).nullable().optional(),
    grid_lines: z.enum(["none", "horizontal", "vertical", "both"]).nullable().optional(),
    cumulative: z.boolean().nullable().optional(),
    smooth_line: z.boolean().nullable().optional(),
    hide_line_fill_area: z.boolean().nullable().optional(),
    group_style: z.enum(["normal", "percent", "side_by_side"]).nullable().optional(),
    y_axis_min: z.number().nullable().optional(),
    y_axis_max: z.number().nullable().optional(),
    donut_labels: z.enum(["none", "value", "name", "name_and_value"]).nullable().optional(),
    hide_title: z.boolean().nullable().optional(),
    stack_by: STRICT_CHART_GROUP_BY_SCHEMA.nullable().optional(),
    reference_lines: z.array(CHART_REFERENCE_LINE_SCHEMA).max(100).nullable().optional(),
    caption: z.string().nullable().optional(),
    color_by_value: z.boolean().nullable().optional(),
  })
  .superRefine((cfg, ctx) => {
    if (
      typeof cfg.y_axis_min === "number" &&
      typeof cfg.y_axis_max === "number" &&
      cfg.y_axis_min > cfg.y_axis_max
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["y_axis_min"],
        message: "y_axis_min cannot exceed y_axis_max.",
      });
    }
    // Notion supports results-mode charts using property axes without a
    // value/y_axis aggregation. Do not impose an API rule that is not there.
  });

export const TYPED_VIEW_CONFIGURATION_SCHEMA = z
  .discriminatedUnion("type", [
    TABLE_VIEW_CONFIG_SCHEMA,
    BOARD_VIEW_CONFIG_SCHEMA,
    CALENDAR_VIEW_CONFIG_SCHEMA,
    TIMELINE_VIEW_CONFIG_SCHEMA,
    GALLERY_VIEW_CONFIG_SCHEMA,
    LIST_VIEW_CONFIG_SCHEMA,
    MAP_VIEW_CONFIG_SCHEMA,
    FORM_VIEW_CONFIG_SCHEMA,
    CHART_VIEW_CONFIG_SCHEMA,
  ])
  .describe(
    "Typed Notion view configuration matching `type` (table, board, calendar, timeline, gallery, list, map, form, chart)."
  );

// Explicit discriminators must pass the typed schema. Old clients may send
// opaque configuration objects without a discriminator; preserve them intact.
export const VIEW_CONFIGURATION_SCHEMA = z.union([
  TYPED_VIEW_CONFIGURATION_SCHEMA,
  z.looseObject({ type: z.never().optional() }),
]).describe("Strict typed chart configuration (unknown keys rejected; y_axis_min must not exceed y_axis_max, checked at runtime), other typed view configuration, or legacy opaque object without a type discriminator. Legacy mode does not validate provider fields.");