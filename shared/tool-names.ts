// Plugin registration is synchronous and runs before chat loads. Reserve these
// names without importing tool implementations. The plugin tests check exact parity.
export const nativeToolNames: ReadonlySet<string> = new Set([
  'list_connected_tools', 'call_connected_tool', 'web_fetch', 'get_workspace_overview',
  'search', 'list_collections', 'list_pages', 'get_page',
  'create_page', 'update_page', 'insert_markdown', 'replace_page_content',
  'update_block', 'create_artifact', 'update_artifact', 'set_task_status',
  'move_block', 'delete_block', 'set_property', 'rename_tag',
  'list_comments', 'add_comment', 'resolve_comment', 'get_journal',
  'add_to_journal', 'schedule_task', 'get_backlinks', 'get_slides',
  'trash_page', 'archive_page', 'move_page', 'create_collection',
  'add_property', 'add_view', 'list_plugins', 'get_plugin',
  'save_plugin', 'get_plugin_sdk_docs', 'get_recent_changes',
]);
