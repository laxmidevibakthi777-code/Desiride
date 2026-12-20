/**
 * DesiRide — Beginner-Friendly Configuration File
 * ----------------------------------------------
 * Edit the values below to customize fares, Mappls Maps, and your town's details.
 * No coding experience required—just change the numbers or text inside quotes.
 */

export const CONFIG = {
  // 1. MAPPLS (MapmyIndia) WEB SDK API KEY
  // Paste your Mappls REST/Map SDK key between the quotes below when ready.
  // Example: MAPPLS_API_KEY: "your_32_char_mappls_key_here"
  // SECURITY REMINDER: In your Mappls Console (apis.mappls.com), restrict this
  // key by HTTP Referrer / Allowed Domain (e.g. your app domain) so nobody else
  // can copy it from the browser and drain your free-tier API quota.
  // While this is empty (""), the app automatically uses the interactive fallback map.
  MAPPLS_API_KEY: "1e375788be35b2be061397b479c9b44c",

  // 2. ADMIN / DISPATCH WHATSAPP NUMBER, ADMIN EMAIL & OTP MODE
  ADMIN_WHATSAPP_NUMBER: "919876543210",
  ADMIN_EMAIL: "laxmirasoi56@gmail.com",
  // Set to true only after enabling Firebase Blaze billing for SMS and adding your domain to Firebase Authorized Domains.
  ENABLE_FIREBASE_SMS_AUTH: false,

  // 3. DEFAULT TOWN CENTER COORDINATES (Fallback when GPS is turned off/denied)
  TOWN_DEFAULT_CENTER: {
    lat: 26.8467,
    lng: 80.9462,
    name: "Main Bazaar Chowk",
  },

  // 4. VEHICLE TYPES & FARE RATES (in Indian Rupees ₹)
  // Formula: Total Fare = baseFare + (distanceKm * perKmRate)
  // Minimum fare ensures very short trips still pay drivers fairly.
  VEHICLES: [
    {
      id: "bike",
      name: "Bike",
      hinglishLabel: "Tez Bike",
      tagline: "1 sawari · Fast & affordable",
      capacity: "1 Seat",
      etaMins: 3,
      baseFare: 15,
      perKmRate: 7,
      minFare: 20,
    },
    {
      id: "erickshaw",
      name: "E-Rickshaw",
      hinglishLabel: "E-Rickshaw (Toto)",
      tagline: "4 sawari · Quiet town ride",
      capacity: "4 Seats",
      etaMins: 4,
      baseFare: 20,
      perKmRate: 9,
      minFare: 25,
    },
    {
      id: "auto",
      name: "Auto",
      hinglishLabel: "Auto Rickshaw",
      tagline: "3 sawari · Luggage & family",
      capacity: "3 Seats",
      etaMins: 5,
      baseFare: 25,
      perKmRate: 12,
      minFare: 30,
    },
  ],

  // 5. POPULAR TOWN LANDMARKS & ROAD INTERSECTIONS (Quick-tap stops for easy booking)
  POPULAR_LANDMARKS: [
    { name: "Railway Station", lat: 26.8392, lng: 80.9348 },
    { name: "Main Bazaar Chowk", lat: 26.8467, lng: 80.9462 },
    { name: "Sabzi Mandi", lat: 26.8535, lng: 80.9524 },
    { name: "District Hospital", lat: 26.8581, lng: 80.9395 },
    { name: "Bus Stand", lat: 26.8424, lng: 80.9590 },
    { name: "Civil Lines Crossroad", lat: 26.8501, lng: 80.9312 },
    { name: "University Gate", lat: 26.8624, lng: 80.9250 },
    { name: "Temple Square Intersection", lat: 26.8440, lng: 80.9505 },
    { name: "Tech Park Crossing", lat: 26.8550, lng: 80.9620 },
  ],
};

export default CONFIG;
