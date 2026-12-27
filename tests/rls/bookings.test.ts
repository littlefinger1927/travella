import { describe, expect, it } from "vitest";
import { createTrip, guest, join, ok, psql, visitor } from "./helpers";

async function setup() {
  const org = await guest();
  const leo = await guest();
  const trip = await createTrip(org, "Bookings", "Maya");
  await join(leo, trip.invite_code, "Leo");
  const rows = await ok(org.from("members").select("id").eq("trip_id", trip.id).order("created_at"));
  return { org, leo, trip, mayaId: rows[0].id as string, leoId: rows[1].id as string };
}

const booking = (trip: string, over: Record<string, unknown> = {}) => ({
  p_trip: trip,
  p_category: "accommodation",
  p_title: "Casa do Sol",
  p_status: "booked",
  p_provider: "Direct",
  p_reference: "AB12",
  p_url: "https://example.com/b",
  p_booked_on: "2027-01-05",
  p_amount_minor: 96000,
  p_cancel_by: "2027-04-01",
  p_notes: "Two rooms",
  p_responsible: null,
  p_item: null,
  p_expense: null,
  ...over,
});

const item = async (c: Awaited<ReturnType<typeof guest>>, trip: string, title = "Hotel") =>
  (await ok(c.rpc("add_budget_item", { p_trip: trip, p_category: "accommodation", p_title: title, p_amount_minor: 90000, p_pricing_unit: "per_group" }))) as string;

describe("bookings", () => {
  it("any member records one; everyone on the trip reads it; outsiders and visitors do not", async () => {
    const { org, leo, trip } = await setup();
    const id = await ok(leo.rpc("add_booking", booking(trip.id)));
    const seen = await ok(org.from("bookings").select("*").eq("trip_id", trip.id));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ id, title: "Casa do Sol", status: "booked", reference: "AB12" });
    const stranger = await guest();
    expect(await ok(stranger.from("bookings").select("*").eq("trip_id", trip.id))).toHaveLength(0);
    expect((await stranger.rpc("add_booking", booking(trip.id))).error?.message).toContain("not a member");
    expect((await visitor().from("bookings").select("*")).error).not.toBeNull();
    expect((await visitor().rpc("add_booking", booking(trip.id))).error).not.toBeNull();
    expect((await leo.from("bookings").update({ title: "x" }).eq("id", id)).error).not.toBeNull();
    expect((await leo.from("bookings").delete().eq("id", id)).error).not.toBeNull();
  });

  it("only the person who added it or the organizer changes or removes it", async () => {
    const { org, leo, trip } = await setup();
    const mine = await ok(org.rpc("add_booking", booking(trip.id)));
    const fields: Record<string, unknown> = booking(trip.id, { p_title: "Changed" });
    delete fields.p_trip;
    expect((await leo.rpc("update_booking", { p_booking: mine, ...fields })).error?.message).toContain("only the organizer");
    expect((await leo.rpc("delete_booking", { p_booking: mine })).error?.message).toContain("only the organizer");
    const theirs = await ok(leo.rpc("add_booking", booking(trip.id)));
    expect((await org.rpc("update_booking", { p_booking: theirs, ...fields })).error).toBeNull();
    expect((await org.rpc("delete_booking", { p_booking: theirs })).error).toBeNull();
  });

  it("refuses bad input", async () => {
    const { org, trip } = await setup();
    const other = await setup();
    const foreign = await item(other.org, other.trip.id);
    const bad: [Record<string, unknown>, string][] = [
      [{ p_title: "   " }, "title"],
      [{ p_status: "paid" }, "status"],
      [{ p_category: "reserve" }, "category"],
      [{ p_url: "javascript:alert(1)" }, "link"],
      [{ p_amount_minor: 0 }, "amount"],
      [{ p_responsible: other.mayaId }, "member of this trip"],
      [{ p_item: foreign }, "planned cost"],
    ];
    for (const [over, message] of bad) {
      expect((await org.rpc("add_booking", booking(trip.id, over))).error?.message, message).toContain(message);
    }
  });

  it("one planned cost has one live booking; a cancelled one frees it", async () => {
    const { org, trip } = await setup();
    const cost = await item(org, trip.id);
    const first = await ok(org.rpc("add_booking", booking(trip.id, { p_item: cost })));
    expect((await org.rpc("add_booking", booking(trip.id, { p_item: cost }))).error?.message).toContain("already");
    const fields: Record<string, unknown> = booking(trip.id, { p_item: cost, p_status: "cancelled" });
    delete fields.p_trip;
    await ok(org.rpc("update_booking", { p_booking: first, ...fields }));
    expect((await org.rpc("add_booking", booking(trip.id, { p_item: cost }))).error).toBeNull();
  });

  it("only the organizer or whoever added a planned cost may have a booking replace it", async () => {
    const { org, leo, trip } = await setup();
    const mayas = await item(org, trip.id, "Villa");
    const leos = await item(leo, trip.id, "Surf lessons");
    const refusal = "only the organizer or the person who added that planned cost";
    expect((await leo.rpc("add_booking", booking(trip.id, { p_item: mayas }))).error?.message).toContain(refusal);
    const own = await ok(leo.rpc("add_booking", booking(trip.id, { p_item: leos })));
    const fields = (over: Record<string, unknown>) => {
      const f: Record<string, unknown> = booking(trip.id, over);
      delete f.p_trip;
      return { p_booking: own, ...f };
    };
    expect((await leo.rpc("update_booking", fields({ p_item: mayas }))).error?.message).toContain(refusal);
    // A link the organizer set stays through the member's later edits.
    await ok(org.rpc("update_booking", fields({ p_item: mayas })));
    expect((await leo.rpc("update_booking", fields({ p_item: mayas, p_notes: "Paid" }))).error).toBeNull();
  });

  it("an amount fixes the currency", async () => {
    const { org, trip } = await setup();
    await ok(org.rpc("add_booking", booking(trip.id)));
    expect((await org.rpc("set_trip_currency", { p_trip: trip.id, p_currency: "EUR" })).error?.message).toContain("currency cannot change");
  });

  it("stays when its author merges or leaves, and goes with the trip", async () => {
    const { org, leo, trip, mayaId, leoId } = await setup();
    const id = await ok(leo.rpc("add_booking", booking(trip.id, { p_responsible: leoId })));
    await ok(leo.rpc("leave_trip", { p_trip: trip.id }));
    expect(psql(`select count(*) from public.bookings where id = '${id}'`)).toBe("1");
    psql(`select public.merge_member('${leoId}', '${mayaId}')`);
    expect(psql(`select created_by || ' ' || responsible_id from public.bookings where id = '${id}'`)).toBe(`${mayaId} ${mayaId}`);
    await ok(org.rpc("delete_trip", { p_trip: trip.id }));
    expect(psql(`select count(*) from public.bookings where id = '${id}'`)).toBe("0");
  });
});
