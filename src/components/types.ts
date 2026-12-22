export type TripSummary = {
  id: string;
  status: "planning" | "locked" | "completed" | "cancelled";
  start_date: string | null;
  end_date: string | null;
};

export type TripMember = {
  id: string;
  user_id: string;
  display_name: string;
  role: "organizer" | "member";
};
