// Weather from Open-Meteo: free, no API key. Location comes from config.local.json.
const { log } = require("../log");

const CODES = {
  0: "clear", 1: "mostly clear", 2: "partly cloudy", 3: "overcast", 45: "foggy", 48: "freezing fog",
  51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 56: "freezing drizzle", 57: "freezing drizzle",
  61: "light rain", 63: "rain", 65: "heavy rain", 66: "freezing rain", 67: "freezing rain",
  71: "light snow", 73: "snow", 75: "heavy snow", 77: "snow grains",
  80: "rain showers", 81: "rain showers", 82: "violent rain showers", 85: "snow showers", 86: "heavy snow showers",
  95: "thunderstorms", 96: "thunderstorms with hail", 99: "thunderstorms with heavy hail"
};

let cachedPlace = null;

const getJson = async url => {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`weather service returned ${res.status}`);
  return res.json();
};

const findPlace = async location => {
  if (location.latitude != null && location.longitude != null) {
    return { latitude: location.latitude, longitude: location.longitude, name: location.name || "home" };
  }
  if (!location.name) return null;
  if (cachedPlace) return cachedPlace;
  const [city, region] = location.name.split(",").map(s => s.trim());
  const data = await getJson(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=10&language=en&format=json`
  );
  const results = data.results || [];
  const pick =
    (region && results.find(r => [r.admin1, r.country_code, r.country].some(x => x && x.toLowerCase().startsWith(region.toLowerCase())))) ||
    results[0];
  if (!pick) throw new Error(`couldn't find a place called ${location.name}`);
  cachedPlace = { latitude: pick.latitude, longitude: pick.longitude, name: pick.name };
  log("weather", `location: ${pick.name}, ${pick.admin1} (${pick.latitude}, ${pick.longitude})`);
  return cachedPlace;
};

const makeTool = config => ({
  name: "get_weather",
  description:
    "Get the weather at home: current conditions plus the forecast for the next 7 days (highs, lows, chance of rain or snow, wind).",
  parameters: { type: "object", properties: {} },
  run: async () => {
    const place = await findPlace(config.location);
    if (!place) return { error: "No home location is set. The owner needs to set location in config.local.json." };
    const units = config.location.units === "celsius" ? "celsius" : "fahrenheit";
    const wind = units === "celsius" ? "kmh" : "mph";
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
      `&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,precipitation` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,snowfall_sum,wind_speed_10m_max` +
      `&temperature_unit=${units}&wind_speed_unit=${wind}&timezone=auto&forecast_days=7`;
    const w = await getJson(url);
    const round = Math.round;
    return {
      place: place.name,
      units: { temperature: units, wind },
      now: {
        temperature: round(w.current.temperature_2m),
        feels_like: round(w.current.apparent_temperature),
        conditions: CODES[w.current.weather_code] || "unknown",
        wind: round(w.current.wind_speed_10m)
      },
      days: w.daily.time.map((day, i) => ({
        day: new Date(day + "T12:00:00").toLocaleDateString("en-US", { weekday: "long" }) + (i === 0 ? " (today)" : i === 1 ? " (tomorrow)" : ""),
        conditions: CODES[w.daily.weather_code[i]] || "unknown",
        high: round(w.daily.temperature_2m_max[i]),
        low: round(w.daily.temperature_2m_min[i]),
        chance_of_precipitation_percent: w.daily.precipitation_probability_max[i],
        snow: w.daily.snowfall_sum[i] > 0 ? w.daily.snowfall_sum[i] : 0,
        max_wind: round(w.daily.wind_speed_10m_max[i])
      }))
    };
  }
});

module.exports = { makeTool, CODES };
