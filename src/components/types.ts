export type TripSummary = {
  id: string;
  status: "planning" | "locked" | "completed" | "cancelled";
  start_date: string | null;
  end_date: string | null;
  /** ISO 4217 code, one per trip. */
  currency: string;
  group_size: number | null;
  /** Minor units of `currency`; null = no budget. */
  budget_minor: number | null;
  budget_mode: "total" | "per_person";
};

export type TripMember = {
  id: string;
  user_id: string | null;
  display_name: string;
  role: "organizer" | "member";
  /** Set once someone has left or deleted their account. */
  left_at: string | null;
};
