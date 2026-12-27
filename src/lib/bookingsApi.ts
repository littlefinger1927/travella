import { supabase } from "./supabase";
import type { BookingStatus, BudgetBooking, ExpenseCategory } from "./budget";

export type { BookingStatus };

export const BOOKING_STATUSES: readonly BookingStatus[] = ["planned", "selected", "pending", "booked", "cancelled"];
export const STATUS_LABELS: Record<BookingStatus, string> = {
  planned: "Planned",
  selected: "Selected",
  pending: "Booking pending",
  booked: "Booked",
  cancelled: "Cancelled",
};

export type Booking = BudgetBooking & {
  trip_id: string;
  title: string;
  category: ExpenseCategory;
  provider: string | null;
  reference: string | null;
  url: string | null;
  booked_on: string | null;
  cancel_by: string | null;
  notes: string | null;
  responsible_id: string | null;
  created_by: string;
  created_at: string;
};

export type BookingInput = {
  category: ExpenseCategory;
  title: string;
  status: BookingStatus;
  provider: string;
  reference: string;
  url: string;
  bookedOn: string | null;
  amountMinor: number | null;
  cancelBy: string | null;
  notes: string;
  responsibleId: string | null;
  itemId: string | null;
  expenseId: string | null;
};

export async function loadBookings(tripId: string): Promise<Booking[]> {
  const { data, error } = await supabase.from("bookings").select("*").eq("trip_id", tripId).order("created_at");
  if (error) throw error;
  return (data ?? []).map((b) => ({ ...b, amount_minor: b.amount_minor === null ? null : Number(b.amount_minor) })) as Booking[];
}

async function call(fn: string, args: Record<string, unknown>) {
  const { error } = await supabase.rpc(fn, args);
  if (error) throw error;
}

const fields = (b: BookingInput) => ({
  p_category: b.category,
  p_title: b.title,
  p_status: b.status,
  p_provider: b.provider,
  p_reference: b.reference,
  p_url: b.url,
  p_booked_on: b.bookedOn,
  p_amount_minor: b.amountMinor,
  p_cancel_by: b.cancelBy,
  p_notes: b.notes,
  p_responsible: b.responsibleId,
  p_item: b.itemId,
  p_expense: b.expenseId,
});

export const addBooking = (trip: string, b: BookingInput) => call("add_booking", { p_trip: trip, ...fields(b) });
export const updateBooking = (booking: string, b: BookingInput) => call("update_booking", { p_booking: booking, ...fields(b) });
export const deleteBooking = (booking: string) => call("delete_booking", { p_booking: booking });
