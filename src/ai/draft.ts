// A snapshot, never a live reference to the page. Only the visible rows chosen by the person
// (or the quoted words of one row) travel with their question.
export interface AgentSelection {
  pageId: string;
  title: string;
  lines: { blockId: string; text: string; depth: number }[];
  quoteAt?: number;
}

export interface AgentDraft {
  text: string;
  selection?: AgentSelection;
}
