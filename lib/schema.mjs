// Task Hub Canada — GHL data model.
// The setup function creates whatever is missing and never deletes anything,
// so it is safe to run again (Playground now, Art Masterclass Canada later).
//
// GHL limits learned in Playground: max 3 searchable fields per object;
// 'updated_by' is a reserved standard field name.
//
// Design rule: anything an admin may want to change later (statuses, readiness
// items, projects/folders/lists, teams, permissions, extra fields) is stored as
// data in Hub Settings, not as GHL schema. That way new options never need a
// schema change or a redeploy.

export const OBJECTS = [
  {
    key: 'events',
    singular: 'Event',
    plural: 'Events',
    description: 'Task Hub events (pop-up workshops) with venue, sessions and readiness.',
    primary: { key: 'name', name: 'Event name (EN)' },
    searchable: ['name', 'event_code', 'shopify_event_gid'], // GHL allows max 3
    fields: [
      ['event_code', 'Event code', 'TEXT'],          // e.g. CAN-0001
      ['name_fr', 'Event name (FR)', 'TEXT'],
      ['project_id', 'Project ID', 'TEXT'],          // ids point into Hub Settings
      ['folder_id', 'Folder ID', 'TEXT'],
      ['list_id', 'List ID', 'TEXT'],
      ['team_id', 'Team ID', 'TEXT'],
      ['status', 'Status key', 'TEXT'],              // key from Hub Settings → statuses
      ['priority', 'Priority', 'TEXT'],
      ['listing_status', 'Listing status', 'TEXT'],
      ['assignees', 'Assignee user IDs (comma separated)', 'TEXT'],
      ['start_date', 'Start date', 'DATE'],
      ['end_date', 'End date', 'DATE'],
      ['sessions_json', 'Sessions (JSON: date, time, capacity)', 'LARGE_TEXT'],
      ['capacity', 'Capacity per session', 'NUMERICAL'],
      ['venue_id', 'Venue record ID', 'TEXT'],
      ['venue_name', 'Venue name', 'TEXT'],
      ['venue_address', 'Venue address', 'TEXT'],
      ['city', 'City', 'TEXT'],
      ['province', 'Province', 'TEXT'],
      ['postal_code', 'Postal code', 'TEXT'],
      ['maps_link', 'Google Maps link', 'TEXT'],
      ['venue_cost', 'Venue cost (CAD, before tax)', 'MONETORY'],
      ['tax_type', 'Tax type (GST / HST / GST+QST / none)', 'TEXT'],
      ['tax_amount', 'Tax amount (CAD)', 'MONETORY'],
      ['venue_cost_details', 'Venue cost details', 'LARGE_TEXT'],
      ['venue_contact_id', 'Venue contact (GHL contact ID)', 'TEXT'],
      ['description_en', 'Description (EN)', 'LARGE_TEXT'],
      ['description_fr', 'Description (FR)', 'LARGE_TEXT'],
      ['venue_notes', 'Venue notes', 'LARGE_TEXT'],
      ['event_link', 'Event link', 'TEXT'],
      ['global_link', 'Global link', 'TEXT'],
      ['readiness_json', 'Manual readiness items (JSON)', 'LARGE_TEXT'],
      ['extra_fields_json', 'Admin-defined extra fields (JSON)', 'LARGE_TEXT'],
      ['shopify_event_gid', 'Shopify event metaobject GID', 'TEXT'],
      ['shopify_product_handle', 'Shopify product handle', 'TEXT'],
      ['ghl_product_id', 'GHL product ID', 'TEXT'],
      ['drive_folder_url', 'Google Drive folder URL', 'TEXT'],
      ['tickets_sold', 'Tickets sold (cached)', 'NUMERICAL'],
      ['archived', 'Archived', 'TEXT'],              // "true"/"false"
    ],
  },
  {
    key: 'bookings',
    singular: 'Booking',
    plural: 'Bookings',
    description: 'One row per Shopify workshop line item, with the session the customer picked.',
    primary: { key: 'booking_key', name: 'Booking key' }, // shopify line item id
    searchable: ['booking_key', 'event_gid', 'customer_email'], // GHL allows max 3
    fields: [
      ['shopify_order_id', 'Shopify order ID', 'TEXT'],
      ['order_name', 'Shopify order number', 'TEXT'],
      ['event_gid', 'Shopify event metaobject GID', 'TEXT'],
      ['product_handle', 'Product handle', 'TEXT'],
      ['product_title', 'Product title', 'TEXT'],
      ['date_key', 'Session date (YYYY-MM-DD)', 'TEXT'],
      ['time_label', 'Session time', 'TEXT'],
      ['session_start', 'Session start (ISO)', 'TEXT'],
      ['venue_address', 'Venue address', 'TEXT'],
      ['lamp_type', 'Lamp / product option', 'TEXT'],
      ['qty', 'Tickets', 'NUMERICAL'],
      ['refunded_qty', 'Tickets refunded', 'NUMERICAL'],
      ['amount', 'Amount paid (CAD)', 'MONETORY'],
      ['status', 'Status (paid / refunded / cancelled)', 'TEXT'],
      ['customer_name', 'Customer name', 'TEXT'],
      ['customer_email', 'Customer email', 'EMAIL'],
      ['ghl_contact_id', 'GHL contact ID', 'TEXT'],
      ['task_event_id', 'Task Hub event record ID', 'TEXT'],
      ['ordered_at', 'Ordered at (ISO)', 'TEXT'],
    ],
  },
  {
    key: 'subtasks',
    singular: 'Subtask',
    plural: 'Subtasks',
    description: 'Checklist-style subtasks under a Task Hub event.',
    primary: { key: 'title', name: 'Title' },
    searchable: ['title', 'event_id', 'assignee'],
    fields: [
      ['event_id', 'Event record ID', 'TEXT'],
      ['done', 'Done', 'TEXT'],                       // "true"/"false"
      ['assignee', 'Assignee user ID', 'TEXT'],
      ['due_date', 'Due date', 'DATE'],
      ['sort_order', 'Sort order', 'NUMERICAL'],
    ],
  },
  {
    key: 'activity',
    singular: 'Activity',
    plural: 'Activity',
    description: 'Comments, @mentions and change history. The Inbox is built from this.',
    primary: { key: 'summary', name: 'Summary' },
    searchable: ['summary', 'event_id', 'mentions'], // GHL allows max 3
    fields: [
      ['event_id', 'Event record ID', 'TEXT'],
      ['type', 'Type (comment / status / created / updated / assigned)', 'TEXT'],
      ['author_user_id', 'Author user ID', 'TEXT'],
      ['author_name', 'Author name', 'TEXT'],
      ['body', 'Body', 'LARGE_TEXT'],
      ['mentions', 'Mentioned user IDs (comma separated)', 'TEXT'],
      ['notify_user_ids', 'Notify user IDs (comma separated)', 'TEXT'],
      ['read_by', 'Read by user IDs (comma separated)', 'LARGE_TEXT'],
      ['created_at', 'Created at (ISO)', 'TEXT'],
    ],
  },
  {
    key: 'venues',
    singular: 'Venue',
    plural: 'Venues',
    description: 'Venue archive: every venue used or researched, reusable for new events.',
    primary: { key: 'name', name: 'Venue name' },
    searchable: ['name', 'city', 'province'],
    fields: [
      ['address', 'Address', 'TEXT'],
      ['city', 'City', 'TEXT'],
      ['province', 'Province', 'TEXT'],
      ['postal_code', 'Postal code', 'TEXT'],
      ['maps_link', 'Google Maps link', 'TEXT'],
      ['capacity', 'Room capacity', 'NUMERICAL'],
      ['typical_cost', 'Typical cost (CAD)', 'MONETORY'],
      ['contact_name', 'Contact name', 'TEXT'],
      ['contact_email', 'Contact email', 'EMAIL'],
      ['contact_phone', 'Contact phone', 'PHONE'],
      ['ghl_contact_id', 'GHL contact ID', 'TEXT'],
      ['notes', 'Notes', 'LARGE_TEXT'],
      ['last_used', 'Last used', 'DATE'],
      ['times_used', 'Times used', 'NUMERICAL'],
    ],
  },
  {
    key: 'recommended_locations',
    singular: 'Recommended Location',
    plural: 'Recommended Locations',
    description: 'Cities suggested for future pop-ups.',
    primary: { key: 'city', name: 'City' },
    searchable: ['city', 'province', 'status'],
    fields: [
      ['province', 'Province', 'TEXT'],
      ['status', 'Status (suggested / approved / scheduled / rejected)', 'TEXT'],
      ['score', 'Score', 'NUMERICAL'],
      ['notes', 'Notes', 'LARGE_TEXT'],
      ['suggested_by', 'Suggested by user ID', 'TEXT'],
      ['venue_id', 'Linked venue record ID', 'TEXT'],
    ],
  },
  {
    key: 'hub_settings',
    singular: 'Hub Setting',
    plural: 'Hub Settings',
    description: 'Task Hub configuration: projects/folders/lists, statuses, readiness, teams, permissions.',
    primary: { key: 'setting_key', name: 'Setting key' },
    searchable: ['setting_key'],
    fields: [
      ['value_json', 'Value (JSON)', 'LARGE_TEXT'],
      ['changed_by', 'Changed by user ID', 'TEXT'], // 'updated_by' is reserved by GHL
      ['updated_at', 'Updated at (ISO)', 'TEXT'],
    ],
  },
];

// Links to GHL contacts, so bookings and venue contacts show up on the contact record.
export const ASSOCIATIONS = [
  { key: 'taskhub_booking_contact', first: 'bookings', firstLabel: 'Booking', second: 'contact', secondLabel: 'Customer' },
  { key: 'taskhub_venue_contact', first: 'venues', firstLabel: 'Venue', second: 'contact', secondLabel: 'Venue contact' },
  { key: 'taskhub_event_contact', first: 'events', firstLabel: 'Event', second: 'contact', secondLabel: 'Venue contact' },
];

// Starting configuration, copied from the US Task Hub. Admins edit these in Settings.
export const DEFAULT_SETTINGS = {
  statuses: [
    { key: 'planned', label: 'Planned', label_fr: 'Planifié', color: '#64748b' },
    { key: 'research', label: 'Research', label_fr: 'Recherche', color: '#6366f1' },
    { key: 'contracting', label: 'Contracting', label_fr: 'Contrat', color: '#ef4444' },
    { key: 'venue_secured', label: 'Venue Secured', label_fr: 'Lieu confirmé', color: '#f97316' },
    { key: 'ready_for_sale', label: 'Ready for Sale', label_fr: 'Prêt à vendre', color: '#eab308' },
    { key: 'live', label: 'Live on Website', label_fr: 'En ligne', color: '#22c55e' },
    { key: 'rescheduled', label: 'Rescheduled', label_fr: 'Reporté', color: '#a855f7' },
  ],
  // auto = checked from event fields; manual = ticked by the role named in owner_role
  readiness: [
    { key: 'date', label: 'Date', type: 'auto', check: 'start_date' },
    { key: 'sessions', label: 'Sessions', type: 'auto', check: 'sessions_json' },
    { key: 'venue', label: 'Venue', type: 'auto', check: 'venue_name' },
    { key: 'address', label: 'Address valid', type: 'auto', check: 'venue_address' },
    { key: 'cost', label: 'Venue cost', type: 'auto', check: 'venue_cost' },
    { key: 'capacity', label: 'Capacity', type: 'auto', check: 'capacity' },
    { key: 'funart', label: 'FunArt', type: 'manual', owner_role: 'planner' },
    { key: 'global', label: 'Global', type: 'manual', owner_role: 'planner' },
    { key: 'listing', label: 'Listing', type: 'manual', owner_role: 'planner' },
    { key: 'ads', label: 'Ads', type: 'manual', owner_role: 'planner' },
  ],
  // field must be filled once an event reaches this status (or any later one)
  required_from: [
    { field: 'venue_address', status: 'venue_secured' },
    { field: 'venue_cost', status: 'contracting' },
  ],
  teams: [{ id: 'team_canada', name: 'Canada' }],
  roles: [{ key: 'planner', label: 'Planner' }, { key: 'operations', label: 'Operations' }, { key: 'instructor', label: 'Instructor' }],
  // GHL admins always see everything. Other users get what is listed here.
  permissions: { users: {} }, // { "<ghlUserId>": { role: "planner", projects: ["*"], teams: ["*"], can_edit: true } }
  hierarchy: {
    projects: [
      { id: 'p_events', name: 'Events', folders: [
        { id: 'f_2027', name: '2027', lists: [] },
      ] },
      { id: 'p_marketing', name: 'Marketing', folders: [] },
      { id: 'p_general', name: 'General', folders: [] },
    ],
  },
  provinces_tax: { // default rates; editable
    ON: { type: 'HST', rate: 13 }, NS: { type: 'HST', rate: 14 }, NB: { type: 'HST', rate: 15 },
    NL: { type: 'HST', rate: 15 }, PE: { type: 'HST', rate: 15 }, QC: { type: 'GST+QST', rate: 14.975 },
    BC: { type: 'GST+PST', rate: 12 }, MB: { type: 'GST+PST', rate: 12 }, SK: { type: 'GST+PST', rate: 11 },
    AB: { type: 'GST', rate: 5 }, NT: { type: 'GST', rate: 5 }, NU: { type: 'GST', rate: 5 }, YT: { type: 'GST', rate: 5 },
  },
  id_counter: { next: 1, prefix: 'CAN' },
};
