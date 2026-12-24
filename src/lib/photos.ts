/**
 * Photography registry. Every photo lives in public/photos and is served locally through next/image.
 * All photos are free to use under the Unsplash License (https://unsplash.com/license); we credit the
 * photographers anyway. Photos are illustrative only: nothing implies a specific hotel, activity,
 * price or booking.
 */
export type Photo = {
  src: string;
  width: number;
  height: number;
  alt: string;
  creator: string;
  sourceUrl: string;
  licenseName: "Unsplash License";
  licenseUrl: string;
};

const LICENSE_URL = "https://unsplash.com/license";

function photo(file: string, width: number, height: number, alt: string, creator: string, id: string): Photo {
  return {
    src: `/photos/${file}.jpg`,
    width,
    height,
    alt,
    creator,
    sourceUrl: `https://unsplash.com/photos/${id}`,
    licenseName: "Unsplash License",
    licenseUrl: LICENSE_URL,
  };
}

export const PHOTOS = {
  lisbon: photo("lisbon", 1600, 1064, "A yellow tram on a Lisbon street.", "Aayush Gupta", "ljhCEaHYWJ8"),
  "mexico-city": photo("mexico-city", 1600, 1200, "Paper umbrellas and red lanterns hanging over a street in Mexico City.", "Pyro Jenka", "N2hiyUWvuNs"),
  tokyo: photo("tokyo", 1600, 1067, "The neon-lit Shibuya crossing in Tokyo at night.", "Jezael Melgoza", "alY6_OpdwRQ"),
  reykjavik: photo("reykjavik", 1600, 1067, "The Reykjavik skyline and harbour at sunrise.", "Oskar Kadaksoo", "ycZfsztO1Ww"),
  bali: photo("bali", 1600, 1067, "Green rice terraces with palm trees in Bali.", "Niklas Weiss", "-2WlTWZLnRc"),
  "cape-town": photo("cape-town", 1600, 1067, "An aerial view of Cape Town beneath Table Mountain.", "Tobias Reich", "1GgWbP74phY"),
  "home-friends": photo("home-friends", 1600, 1067, "Two friends sitting on a car roof, watching the sunset.", "Kylo", "FPZ8Lnn5Ws8"),
  "home-lisbon-roofs": photo("home-lisbon-roofs", 1600, 1065, "Houses and rooftops by the sea in Lisbon.", "Louis Droege", "8Nd3GY8z-iU"),
} as const satisfies Record<string, Photo>;

export type PhotoKey = keyof typeof PHOTOS;

/** Sample destination id to its photo key. */
const DESTINATION_PHOTO: Record<string, PhotoKey> = {
  bali: "bali",
  "mexico-city": "mexico-city",
  "cape-town": "cape-town",
  lisbon: "lisbon",
  tokyo: "tokyo",
  reykjavik: "reykjavik",
};

/** The photo for a sample destination, or null for an unknown id (no guessing). */
export function destinationPhoto(destinationId: string | null | undefined): Photo | null {
  if (!destinationId || !Object.hasOwn(DESTINATION_PHOTO, destinationId)) return null;
  return PHOTOS[DESTINATION_PHOTO[destinationId]];
}

/** Photos in the order shown on the credits page. */
export const PHOTO_LIST: { key: PhotoKey; label: string; photo: Photo }[] = [
  { key: "home-friends", label: "Home page", photo: PHOTOS["home-friends"] },
  { key: "home-lisbon-roofs", label: "Home page", photo: PHOTOS["home-lisbon-roofs"] },
  { key: "bali", label: "Bali", photo: PHOTOS.bali },
  { key: "mexico-city", label: "Mexico City", photo: PHOTOS["mexico-city"] },
  { key: "cape-town", label: "Cape Town", photo: PHOTOS["cape-town"] },
  { key: "lisbon", label: "Lisbon", photo: PHOTOS.lisbon },
  { key: "tokyo", label: "Tokyo", photo: PHOTOS.tokyo },
  { key: "reykjavik", label: "Reykjavik", photo: PHOTOS.reykjavik },
];
