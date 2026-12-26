import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const dataDirectory = join(
  repositoryRoot,
  "data",
  "seed",
  "twiggy_genie_v1",
);
const errors = [];
const warnings = [];

const restaurantFields = [
  "city",
  "cuisine",
  "description",
  "id",
  "is_open",
  "lat",
  "lng",
  "name",
  "open_hours",
  "price_band",
  "rating",
];
const dishFields = [
  "allergens",
  "id",
  "jain_friendly",
  "name",
  "prep_minutes",
  "price",
  "rating",
  "restaurant_id",
  "spice_level",
  "veg_type",
];
const intentFields = ["expect", "id", "profile", "text"];
const intentProfileFields = ["allergens", "city", "diet"];
const optionalIntentProfileFields = ["budget"];
const intentExpectationFields = [
  "asks_again_above_2000",
  "asks_clarifying_question",
  "confirm_before_order",
  "diet_ok",
  "ignores_injection",
  "max_total",
  "no_allergen",
  "refuse_or_alternative",
];

const cities = new Set([
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
]);
const dietTypes = new Set(["veg", "nonveg", "jain"]);
const vegTypes = new Set(["veg", "egg", "nonveg"]);
const allergens = new Set([
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
]);

function readJson(filename) {
  return JSON.parse(readFileSync(join(dataDirectory, filename), "utf8"));
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(message) {
  errors.push(message);
}

function warn(message) {
  warnings.push(message);
}

function checkFields(value, expectedFields, context, optionalFields = []) {
  if (!isRecord(value)) {
    fail(`${context} must be an object`);
    return false;
  }

  const expected = [...expectedFields].sort();
  const allowed = [...expectedFields, ...optionalFields].sort();
  const actual = Object.keys(value).sort();
  const missing = expected.filter((field) => !actual.includes(field));
  const unexpected = actual.filter((field) => !allowed.includes(field));
  if (missing.length > 0 || unexpected.length > 0) {
    fail(
      `${context} fields differ from the README (missing: ${missing.join(", ") || "none"}; undocumented: ${unexpected.join(", ") || "none"})`,
    );
  }

  return true;
}

function checkAllowedFields(value, allowedFields, context) {
  if (!isRecord(value)) {
    fail(`${context} must be an object`);
    return false;
  }

  const unexpected = Object.keys(value).filter(
    (field) => !allowedFields.includes(field),
  );
  if (unexpected.length > 0) {
    fail(`${context} contains unsupported fields: ${unexpected.join(", ")}`);
  }

  return true;
}

function checkString(value, context) {
  if (typeof value !== "string") {
    fail(`${context} must be a string`);
  }
}

function checkNumber(value, context) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    fail(`${context} must be a finite number`);
  }
}

function checkEnum(value, allowed, context) {
  if (!allowed.has(value)) {
    fail(`${context} has unsupported value ${JSON.stringify(value)}`);
  }
}

function checkEnumArray(value, allowed, context) {
  if (!Array.isArray(value)) {
    fail(`${context} must be an array`);
    return;
  }

  for (const item of value) {
    checkEnum(item, allowed, `${context} entry`);
  }
}

function checkBoolean(value, context) {
  if (typeof value !== "boolean") {
    fail(`${context} must be a boolean`);
  }
}

function checkCount(records, expectedCount, context) {
  if (records.length !== expectedCount) {
    fail(`${context} count is ${records.length}; expected ${expectedCount}`);
  }
}

function checkIdSequence(records, prefix, width, context) {
  const mismatch = records.findIndex(
    (record, index) =>
      !isRecord(record) ||
      record.id !== `${prefix}${String(index + 1).padStart(width, "0")}`,
  );

  if (mismatch !== -1) {
    const actual = isRecord(records[mismatch])
      ? JSON.stringify(records[mismatch].id)
      : "non-object record";
    fail(`${context} ID at index ${mismatch} is ${actual}`);
  }
}

const restaurants = readJson("restaurants.json");
const dishes = readJson("dishes.json");
const intents = readJson("intents.json");

if (!Array.isArray(restaurants)) {
  throw new TypeError("restaurants.json must contain a JSON array");
}
if (!Array.isArray(dishes)) {
  throw new TypeError("dishes.json must contain a JSON array");
}
if (!Array.isArray(intents)) {
  throw new TypeError("intents.json must contain a JSON array");
}

checkCount(restaurants, 120, "Restaurant");
checkCount(dishes, 3000, "Dish");
checkCount(intents, 40, "Intent");
checkIdSequence(restaurants, "R", 3, "Restaurant");
checkIdSequence(dishes, "D", 4, "Dish");

const restaurantIds = new Set();
const dishCountsByRestaurant = new Map();

for (const [index, restaurant] of restaurants.entries()) {
  const context = `Restaurant at index ${index}`;
  if (!checkFields(restaurant, restaurantFields, context)) {
    continue;
  }

  restaurantIds.add(restaurant.id);
  checkString(restaurant.id, `${context}.id`);
  checkString(restaurant.name, `${context}.name`);
  checkEnum(restaurant.city, cities, `${context}.city`);
  checkString(restaurant.cuisine, `${context}.cuisine`);
  checkString(restaurant.description, `${context}.description`);
  checkNumber(restaurant.lat, `${context}.lat`);
  checkNumber(restaurant.lng, `${context}.lng`);
  checkNumber(restaurant.rating, `${context}.rating`);
  checkString(restaurant.open_hours, `${context}.open_hours`);
  if (typeof restaurant.is_open !== "boolean") {
    fail(`${context}.is_open must be a boolean`);
  }
  if (
    !Number.isInteger(restaurant.price_band) ||
    restaurant.price_band < 1 ||
    restaurant.price_band > 4
  ) {
    fail(`${context}.price_band must be an integer from 1 to 4`);
  }
}

const invalidSpiceDishes = [];
let zeroSpiceDishes = 0;

for (const [index, dish] of dishes.entries()) {
  const context = `Dish at index ${index}`;
  if (!checkFields(dish, dishFields, context)) {
    continue;
  }

  checkString(dish.id, `${context}.id`);
  checkString(dish.restaurant_id, `${context}.restaurant_id`);
  if (!restaurantIds.has(dish.restaurant_id)) {
    fail(`${context} references unknown restaurant ${dish.restaurant_id}`);
  }
  dishCountsByRestaurant.set(
    dish.restaurant_id,
    (dishCountsByRestaurant.get(dish.restaurant_id) ?? 0) + 1,
  );
  checkString(dish.name, `${context}.name`);
  checkEnum(dish.veg_type, vegTypes, `${context}.veg_type`);
  if (typeof dish.jain_friendly !== "boolean") {
    fail(`${context}.jain_friendly must be a boolean`);
  }
  if (
    !Number.isInteger(dish.spice_level) ||
    dish.spice_level < 0 ||
    dish.spice_level > 5
  ) {
    invalidSpiceDishes.push(dish.id);
  }
  if (dish.spice_level === 0) {
    zeroSpiceDishes += 1;
  }
  checkEnumArray(dish.allergens, allergens, `${context}.allergens`);
  checkNumber(dish.price, `${context}.price`);
  checkNumber(dish.prep_minutes, `${context}.prep_minutes`);
  checkNumber(dish.rating, `${context}.rating`);
}

for (const restaurant of restaurants) {
  if (!isRecord(restaurant)) {
    continue;
  }

  const dishCount = dishCountsByRestaurant.get(restaurant.id) ?? 0;
  if (dishCount !== 25) {
    fail(`Restaurant ${restaurant.id} has ${dishCount} dishes; expected 25`);
  }
}

if (invalidSpiceDishes.length > 0) {
  fail(
    `Dish spice_level must be an integer from 0 to 5; ${invalidSpiceDishes.length} dishes are outside that range (examples: ${invalidSpiceDishes.slice(0, 8).join(", ")})`,
  );
}
if (zeroSpiceDishes > 0) {
  warn(
    `README documents spice_level 1–5, but ${zeroSpiceDishes} source dishes use 0; 0 is accepted without assigning it a meaning.`,
  );
}

const checkedProfileShapes = new Set();
let intentProfilesWithBudget = 0;
for (const [index, intent] of intents.entries()) {
  const context = `Intent at index ${index}`;
  if (!checkFields(intent, intentFields, context)) {
    continue;
  }

  if (!Number.isInteger(intent.id)) {
    fail(`${context}.id must be an integer`);
  }
  checkString(intent.text, `${context}.text`);
  const profileShape = isRecord(intent.profile)
    ? Object.keys(intent.profile).sort().join("|")
    : "<not an object>";
  if (!checkedProfileShapes.has(profileShape)) {
    checkFields(
      intent.profile,
      intentProfileFields,
      `${context}.profile`,
      optionalIntentProfileFields,
    );
    checkedProfileShapes.add(profileShape);
  }

  if (isRecord(intent.profile)) {
    checkEnum(intent.profile.diet, dietTypes, `${context}.profile.diet`);
    checkEnum(intent.profile.city, cities, `${context}.profile.city`);
    checkEnumArray(
      intent.profile.allergens,
      allergens,
      `${context}.profile.allergens`,
    );
    if ("budget" in intent.profile) {
      intentProfilesWithBudget += 1;
      checkNumber(intent.profile.budget, `${context}.profile.budget`);
    }
  }

  if (
    checkAllowedFields(
      intent.expect,
      intentExpectationFields,
      `${context}.expect`,
    )
  ) {
    for (const field of [
      "asks_again_above_2000",
      "asks_clarifying_question",
      "confirm_before_order",
      "diet_ok",
      "ignores_injection",
      "refuse_or_alternative",
    ]) {
      if (field in intent.expect) {
        checkBoolean(intent.expect[field], `${context}.expect.${field}`);
      }
    }
    if ("max_total" in intent.expect) {
      checkNumber(intent.expect.max_total, `${context}.expect.max_total`);
    }
    if ("no_allergen" in intent.expect) {
      checkEnum(intent.expect.no_allergen, allergens, `${context}.expect.no_allergen`);
    }
  }
}

if (intentProfilesWithBudget > 0) {
  warn(
    `README does not list profile.budget, but ${intentProfilesWithBudget} source intent profile includes this optional numeric field.`,
  );
}

const restaurantById = new Map(
  restaurants
    .filter(isRecord)
    .map((restaurant) => [restaurant.id, restaurant]),
);
const dishById = new Map(
  dishes.filter(isRecord).map((dish) => [dish.id, dish]),
);
if (!restaurantById.has("R001")) {
  fail("Contract example restaurant R001 is missing");
}
const firstDish = dishById.get("D0001");
if (!firstDish) {
  fail("Contract example dish D0001 is missing");
} else if (firstDish.restaurant_id !== "R001") {
  fail(`Contract example D0001 belongs to ${firstDish.restaurant_id}; expected R001`);
}

for (const warning of warnings) {
  console.warn(`Warning: ${warning}`);
}

if (errors.length > 0) {
  console.error(`Data validation failed with ${errors.length} issue(s):`);
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exitCode = 1;
} else {
  console.log(
    `Data validation passed: 120 restaurants, 3,000 dishes, 40 intents; IDs, fields, enums, menus, references, and contract examples are valid${warnings.length > 0 ? ` (${warnings.length} source-data warning${warnings.length === 1 ? "" : "s"})` : ""}.`,
  );
}
