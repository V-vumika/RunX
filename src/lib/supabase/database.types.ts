import type { Inputs } from "@/lib/execution/entry";

export type SavedLanguage = "python" | "javascript";
export type SavedRun = {
  id: string;
  user_id: string;
  title: string;
  language: SavedLanguage;
  code: string;
  stdin: string;
  inputs: Inputs;
  created_at: string;
};
export type SavedRunSummary = Pick<SavedRun, "id" | "title" | "language" | "created_at">;
export type RunDraft = Pick<SavedRun, "code" | "language" | "stdin" | "inputs">;
export type NewSavedRun = RunDraft & { title: string };

/** Schema for the checked-in migration; regenerate if the database changes. */
export type Database = {
  public: {
    Tables: {
      saved_runs: {
        Row: SavedRun;
        Insert: NewSavedRun & { user_id: string; id?: string; created_at?: string };
        Update: Partial<NewSavedRun>;
        Relationships: [];
      };
    };
    Views: { [_ in never]: never };
    Functions: { [_ in never]: never };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};
