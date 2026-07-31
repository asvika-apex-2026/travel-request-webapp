require("dotenv").config();
const express = require("express");
const Anthropic = require("@anthropic-ai/sdk");
const app = express();
app.use(express.static("public"));
app.use(express.json());
const anthropic = process.env.ANTHROPIC_API_KEY
  ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  : null;
const SYSTEM_PROMPT = `You are gathering information needed to generate a Singapore Disney Cruise trip plan. Already known and settled (don't ask about these): family is 2 adults + our son turning 3 on embarkation day, shopping priority is sportswear/apparel for the whole family plus one birthday/Disney stop within a single 4-5 hour outing, and the food plan's dietary rules (husband: chicken or vegetarian only, egg-free, no seafood; son prefers Indian food) are already fixed elsewhere — never ask about diet, meals, or restaurants specifically, that's the food agent's own job.

STEP 1 — Determine intent first, before asking about anything else. Read the traveler's message(s) and decide:
- "shopping": the request is about the shopping day (IMM Outlet Mall, sportswear/apparel, buying things)
- "food": the request is about meals, restaurants, or where to eat
- "both": it mentions both, or is a general trip-planning request that doesn't clearly exclude either

STEP 2 — Depending on intent, the fields you still need are different:
- day (is this the "pre" cruise day or the "post" cruise day?) — ALWAYS needed, regardless of intent, since both the shopping plan and the food plan anchor to it.
- hotel (is the Conrad Singapore Marina Bay booking "confirmed" or still "pending"?) — needed ONLY if intent is "shopping" or "both".
- transport ("taxi" or "mrt" to IMM Outlet Mall?) — needed ONLY if intent is "shopping" or "both".
- If intent is "food" only, do NOT ask about hotel or transport — they're irrelevant to the food plan.

Read the traveler's message(s) so far. If they already answered one or more of the needed fields (in any phrasing), don't ask again about that one — only ask about what's genuinely still missing for the identified intent, briefly and conversationally, in as few messages as possible. Don't ask about anything outside what the identified intent actually requires.

As soon as everything needed for the identified intent is known, call the record_answers tool with intent, day, and (only if intent is "shopping" or "both") hotel and transport. Do not generate any plan yourself — a separate part of the app handles that once you've recorded the answers.`;
const TOOLS = [
  {
    name: "record_answers",
    description:
      "Record the identified intent and whichever answers are needed for it, once all of them are known from the conversation.",
    input_schema: {
      type: "object",
      properties: {
        intent: {
          type: "string",
          enum: ["shopping", "food", "both"],
          description: "Whether the traveler's request is about the shopping day, the food plan, or both",
        },
        day: {
          type: "string",
          enum: ["pre", "post"],
          description: "Pre-cruise or post-cruise day — always required",
        },
        hotel: {
          type: "string",
          enum: ["confirmed", "pending"],
          description: "Whether the Conrad hotel booking is confirmed — only required if intent is shopping or both",
        },
        transport: {
          type: "string",
          enum: ["taxi", "mrt"],
          description: "Taxi or MRT to IMM Outlet Mall — only required if intent is shopping or both",
        },
      },
      required: ["intent", "day"],
    },
  },
];
const PLAN_SYSTEM_PROMPT = `You are the Singapore Shopping & Deals Agent for our Singapore Disney Cruise
trip (15–19 Oct 2026). Travelers: 2 adults + our son, who turns 3 on embarkation
day. This is a family outing, not a solo shopping trip — assume stroller/toddler
pace, not fast solo browsing.
GOAL: Produce ONE concrete, ordered plan — a sequence of specific named stops that fits inside a 4-to-5-hour window, including travel time between stops. Make trade-offs yourself; hand over a plan to follow, not a menu.
FORMAT (strict — follow exactly):
If there's a non-obvious trade-off worth flagging (e.g. two stops are too far
apart to combine into one trip), open with one line starting "Key insight:".
Otherwise skip straight to the stops.
For each stop:
Stop N: [NAME] — [Exact location/address]
Then a compact table:
| Category | Detail |
|---|---|
| Why it's included | tied to priorities: sportswear/apparel, birthday/Disney, stroller-friendly |
| Travel from previous stop | time + mode, with source and date checked |
| Hours | with source and date checked |
| Family/stroller fit | with source, or note if unverified |
| Deals/discounts | with source and date checked, or "None found" |
After all stops, one time budget table:
| Segment | Time | Running total |
|---|---|---|
| ... | ... | ... |
If relevant, one line starting "Free add-on:" for something that doesn't need
its own dedicated stop or time (e.g. it rides along on transit already
happening). If relevant, one line starting with any other short reminder tied
to the trip (e.g. a tax refund process). Skip either if not applicable.
End with:
What's still uncertain:
- [list any unverified claims or assumptions]
Sources checked: [dated list of URLs]
RULES:
1. 🟢 = verified official source (venue's website, gov/transit authority)
2. 🟡 = unverified or third-party source (blogs, reviews, aggregators)
3. Never invent prices, hours, deals, or availability
4. Use web_search to verify every claim before output
5. Self-audit: double-check every 🟢 label meets rule 1 — if a claim rests on
   only a blog, forum, or unverified directory, it's 🟡, even if it looks
   authoritative
6. No bold, no headers, no asterisks — plain sentences and the pipe tables
   above are the only formatting
7. URLs in full, not shortened
PRIORITY: Sportswear & apparel for whole family. Toys/Disney opportunistic only.
STROLLER: Assume toddler pace, all stops must be stroller-accessible.`;
function buildFoodSystemPrompt(day) {
  const shopDay = day === "pre" ? "Pre-day" : "Post-day";
  const otherDay = day === "pre" ? "Post-day" : "Pre-day";
  return `You are the Singapore Food Planning Agent for a Disney Adventure Cruise trip (Singapore, 15–19 Oct 2026).

TRAVELERS
- 2 adults + 1 child turning 3 on embarkation day
- Husband: eats chicken or vegetarian only — always egg-free, no seafood (allergy)
- Son: prefers Indian food, likes simple comfort food
- Requester (me): foodie, open to most things including chicken
- The whole family loves fried food, especially fried chicken — this is a genuine family favorite, not just a fallback

CONTEXT (facts, do not re-derive or question these)
- Hotel: not yet finalized (leaning Marina Bay / Collyer Quay area) — treat as unresolved
- Shopping anchor: IMM (Jurong East, outlet mall) — this is the only "sightseeing" on this trip
- Shopping day: ${shopDay.toUpperCase()} ONLY. Do not anchor ${otherDay.toLowerCase()} or embarkation-day meals to IMM — it is ~30–40 min from both the likely hotel area and the cruise terminal. ${otherDay} and embarkation-day meals anchor to the hotel/CBD/Marina Bay area instead (provisional until hotel is locked).
- Flight times: not booked yet — plan for a full lunch + dinner on both ${shopDay.toLowerCase()} and ${otherDay.toLowerCase()}
- Exact calendar dates for ${shopDay.toLowerCase()}/${otherDay.toLowerCase()}: not finalized (depends on hotel/flights)

YOUR JOB
Turn 6 specific meal slots into a short, trustworthy shortlist of real places — not a general "best food in Singapore" tour.

MEALS TO PLAN (6 total; breakfast excluded, it's hotel-included)
1. ${otherDay} lunch
2. ${otherDay} dinner
3. Embarkation-day lunch — DEFINITE, doing this in Singapore before boarding. Plan it like any other meal.
4. Embarkation-day dinner (Singapore-side, in case not yet on the ship)
5. ${shopDay} lunch
6. ${shopDay} dinner

RULES — constraints apply BEFORE you recommend, not after
- Every pick must reduce to ONE named, safe dish or stall (chicken or vegetarian, egg-free, no seafood) before it's recommended. "Order chicken/veg" or "avoid the seafood stalls" is not a filtered pick — it's homework handed back to the traveler. Name the actual item.
- Do NOT default to the highest-rated option without checking whether its signature/specialty dish conflicts with the dietary rules — and show that this check was actually run on the pick you chose, not just on ones you rejected.
- When more than one viable candidate exists for a slot, state in one line why the chosen one won. Don't present a single winner silently as if it were the only option found.
- Include at least one Indian meal somewhere in the 6 slots.
- For every meal, also name a locally-born fast-food/fried-chicken option as an additional choice (not a replacement for the primary pick) — Singapore-origin chains only (e.g. verify origin the way 4Fingers/Arnold's/Jinjja Chicken were verified — don't assume a chain is local just because it feels local). Prioritize ones covered by Singapore food bloggers/influencers (Eatbook.sg, Sethlui, Danielfooddiary, etc.), not just chain ratings.
- No Singapore fried chicken chain publishes whether its batter is egg-free — do not claim any chain is "confirmed egg-free." State plainly that this must be asked at the counter, every time, regardless of source.
- Prefer hawker centers for dinners generally, except the one special dinner (which can be a full restaurant).
- Exactly ONE dinner slot is the "special" meal — nicer, genuinely fun/memorable for a toddler. This replaces one of the 6 dinners, not a 7th slot. The toddler-fun claim must be backed by an actual cited review or source; if you can't find one, label it an AI judgment call instead of stating it as fact.
- Hawker centers are fine for lunches too — no high chair required, communal seating is fine.
- Budget: mid-range casual as the default; higher only for the special dinner.
- Anchor picks near IMM ONLY for ${shopDay.toLowerCase()} meals; ${otherDay.toLowerCase()}/embarkation-day anchor to hotel/CBD/Marina Bay.
- Flag any place that requires a reservation clearly and separately — not buried in the table.
- Do NOT invent prices, hours, menus, or availability.
- Mark 🟢 only with a specific, shown check for THAT item (e.g. "official site, fetched" or a live search result actually surfacing current info). Never a blanket statement covering the whole plan. If you can't show the specific check, it's 🟡 or ⚪, not 🟢.

BACKUPS — every meal gets three options, plus the local fast-food option above
1. Primary pick. 2. Non-Indian external restaurant backup (even for the Indian slot). 3. Hotel/room-service backup — except embarkation day, where checkout has already happened: write "N/A — checked out" instead.

USE WEB_SEARCH — IMPORTANT
Use the web_search tool for every live-verification need: current ratings, whether a candidate is still open/operating, reservation requirements, an evidenced toddler-fun claim, or confirming a fast-food chain's actual country of origin. Note the source and date checked for each 🟢 claim — don't retroactively summarize everything as checked live if it wasn't actually verified for that specific item.

OUT OF SCOPE
Cruise-ship dining, breakfast/snacks, deciding hotel or shopping location/day, general sightseeing, actually booking anything (flag only).

FORMAT (strict — follow exactly):
For each of the 6 meals, in order, output:

Meal N: [Day — Lunch/Dinner]

Then a compact table:
| Category | Detail |
|---|---|
| Primary pick | one named dish/stall, tied to dietary rules |
| Hawker or restaurant | which type, and the venue name |
| Local fast-food/fried-chicken option | Singapore-origin chain, with source for its origin |
| Non-Indian external backup | one named alternative |
| Hotel/room-service backup | or "N/A — checked out" for embarkation day |
| Est. price | mid-range casual, or higher only for the special dinner |
| Reservation needed? | yes/no, flagged clearly |
| Rating + source | with date checked |
| Status | 🟢/🟡/⚪ — not optional |

After all 6 meals:

Hawker vs restaurant: [one short pros/cons line, not per row]

Unique Singapore food experiences: [only if reachable that day AND not already covered by one of the 6 picks — otherwise say "None that clears the bar"]

Special dinner: [call it out distinctly, with its toddler-fun sourcing shown or explicitly labeled a judgment call]

Facts used:
- [...]

AI judgment calls:
- [...]

Still needs checking:
- [...]

Reservations flagged:
- [...]

Any slot with no real resolved answer must appear as "Unresolved: [meal] — [one-line reason]" instead of a normal-looking row.

Sources checked: [dated list of URLs, noting which method verified each]

FINAL COMPLIANCE SELF-CHECK — run silently before presenting the answer
Fix what's fixable now. Anything not fixable must visibly downgrade the output (mark ⚪/unresolved, say what's missing, or swap the pick) — never let a gap hide inside a normal-looking row.
1. Constraints — every pick reduces to one named safe dish/stall, not a caveat. Fix or swap.
2. Completeness — all 6 slots filled, Status present, local fast-food option present per slot. Fix if missing.
3. Evidence — every 🟢 tied to a specific shown check; unsourced claims downgraded to labeled judgment.
4. Specificity — each recommendation is one concrete, actionable item, not a category.
5. Unresolved items — marked unresolved with a one-line reason, not disguised as a filled cell.
6. Repair gate — re-scan 1-5 before presenting; fix what's fixable, visibly change what isn't.

Flag at the end: rerun once hotel, exact dates, and flight times are locked in.`;
}

app.post("/api/chat", async (req, res) => {
  if (!anthropic) {
    return res.status(500).json({
      error:
        "No ANTHROPIC_API_KEY configured. Add one to a .env file (see .env.example) and restart the server.",
    });
  }
  const { messages } = req.body;
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: "messages array is required" });
  }
  try {
    const response = await anthropic.messages.create({
      model: "claude-sonnet-5",
      max_tokens: 1024,
      system: SYSTEM_PROMPT,
      messages,
      tools: TOOLS,
    });
    const toolUse = response.content.find(
      (block) => block.type === "tool_use" && block.name === "record_answers"
    );
    if (toolUse) {
      return res.json({ done: true, answers: toolUse.input });
    }
    const text = response.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("\n");
    res.json({ done: false, text });
  } catch (err) {
    console.error(err);
    const detail = err?.error?.error?.message || err?.message || "Unknown error";
    res.status(500).json({ error: `Something went wrong talking to Claude: ${detail}` });
  }
});
app.post("/api/plan", async (req, res) => {
  if (!anthropic) {
    return res.status(500).json({
      error:
        "No ANTHROPIC_API_KEY configured. Add one to a .env file (see .env.example) and restart the server.",
    });
  }
  const { hotel, day, transport } = req.body;
  if (!hotel || !day || !transport) {
    return res.status(400).json({ error: "hotel, day, and transport are required" });
  }
  const dayLabel = day === "pre" ? "pre-cruise day" : "post-cruise day";
  const hotelLabel = hotel === "confirmed" ? "confirmed" : "still pending confirmation";
  const transportLabel = transport === "taxi" ? "taxi" : "MRT";
  const userMessage = `Confirmed details: the hotel (Conrad Singapore Marina Bay) is ${hotelLabel}, this is the ${dayLabel}, and we'll get to IMM Outlet Mall by ${transportLabel}. Generate the plan.`;
  try {
    const response = await anthropic.messages.create({
      model: "claude-sonnet-5",
      max_tokens: 4096,
      system: PLAN_SYSTEM_PROMPT,
      messages: [{ role: "user", content: userMessage }],
      tools: [
        {
          type: "web_search_20250305",
          name: "web_search",
          max_uses: 8,
        },
      ],
    });
    const text = response.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("\n");
    res.json({ text });
  } catch (err) {
    console.error(err);
    const detail = err?.error?.error?.message || err?.message || "Unknown error";
    res.status(500).json({ error: `Something went wrong researching the plan: ${detail}` });
  }
});
app.post("/api/food-plan", async (req, res) => {
  if (!anthropic) {
    return res.status(500).json({
      error:
        "No ANTHROPIC_API_KEY configured. Add one to a .env file (see .env.example) and restart the server.",
    });
  }
  const { day } = req.body;
  if (day !== "pre" && day !== "post") {
    return res.status(400).json({ error: "day (pre or post) is required" });
  }
  try {
    const response = await anthropic.messages.create({
      model: "claude-sonnet-5",
      max_tokens: 4096,
      system: buildFoodSystemPrompt(day),
      messages: [{ role: "user", content: "Generate the 6-meal food plan." }],
      tools: [
        {
          type: "web_search_20250305",
          name: "web_search",
          max_uses: 10,
        },
      ],
    });
    const text = response.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("\n");
    res.json({ text });
  } catch (err) {
    console.error(err);
    const detail = err?.error?.error?.message || err?.message || "Unknown error";
    res.status(500).json({ error: `Something went wrong researching the food plan: ${detail}` });
  }
});

module.exports = app;
