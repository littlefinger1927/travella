import { describe, expect, it } from "vitest";
import { validateTripInput, validateTripSettings, type TripInput } from "./tripInput";

const base: TripInput = {
  name: "Lisbon weekend",
  destination: "Lisbon",
  startDate: "2027-05-01",
  endDate: "2027-05-04",
  groupSize: "6",
  displayName: "Maya",
};

describe("validateTripInput", () => {
  it("accepts a valid trip and normalises it", () => {
    const r = validateTripInput({ ...base, name: "  Lisbon weekend  " });
    expect(r).toEqual({
      ok: true,
      value: {
        name: "Lisbon weekend",
        destination: "Lisbon",
        startDate: "2027-05-01",
        endDate: "2027-05-04",
        groupSize: 6,
        displayName: "Maya",
      },
    });
  });

  it("turns blank optional fields into null", () => {
    const r = validateTripInput({ ...base, startDate: "", endDate: "", groupSize: "" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.startDate).toBeNull();
      expect(r.value.endDate).toBeNull();
      expect(r.value.groupSize).toBeNull();
    }
  });

  it("requires a trip name and a display name", () => {
    const r = validateTripInput({ ...base, name: "  ", displayName: "" });
    expect(r).toEqual({
      ok: false,
      errors: ["Trip name is required.", "Your name is required."],
    });
  });

  it("rejects an end date before the start date", () => {
    const r = validateTripInput({ ...base, startDate: "2027-05-04", endDate: "2027-05-01" });
    expect(r).toEqual({ ok: false, errors: ["End date must be on or after the start date."] });
  });

  it("rejects group sizes that are not whole numbers from 1 to 200", () => {
    for (const bad of ["0", "201", "2.5", "abc"]) {
      const r = validateTripInput({ ...base, groupSize: bad });
      expect(r).toEqual({ ok: false, errors: ["Group size must be a whole number from 1 to 200."] });
    }
  });

  it("rejects over-long names", () => {
    const r = validateTripInput({ ...base, name: "x".repeat(81) });
    expect(r).toEqual({ ok: false, errors: ["Trip name must be 80 characters or fewer."] });
  });

  it("rejects an over-long destination", () => {
    const r = validateTripInput({ ...base, destination: "x".repeat(121) });
    expect(r).toEqual({ ok: false, errors: ["Destination must be 120 characters or fewer."] });
  });

  it("rejects a whitespace-only display name", () => {
    const r = validateTripInput({ ...base, displayName: "   " });
    expect(r).toEqual({ ok: false, errors: ["Your name is required."] });
  });
});

describe("validateTripSettings", () => {
  const base = { name: " Porto ", destination: "", startDate: "", endDate: "", groupSize: "" };

  it("applies the same rules as a new trip, without the person's name", () => {
    expect(validateTripSettings(base)).toEqual({
      ok: true,
      value: { name: "Porto", destination: "", startDate: null, endDate: null, groupSize: null },
    });
    expect(validateTripSettings({ ...base, name: "" })).toEqual({ ok: false, errors: ["Trip name is required."] });
  });

  it("keeps both dates on a trip whose dates are locked", () => {
    const refused = { ok: false, errors: ["The dates are locked, so keep both a start and an end date."] };
    expect(validateTripSettings({ ...base, startDate: "2027-05-01" }, true)).toEqual(refused);
    expect(validateTripSettings({ ...base, endDate: "2027-05-04" }, true)).toEqual(refused);
    expect(validateTripSettings({ ...base, startDate: "2027-05-01", endDate: "2027-05-04" }, true).ok).toBe(true);
  });
});
