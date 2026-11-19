# Finding buyers

Everything the agents search comes from **Settings → Business profile**: the offerings, **Who buys it** for each, and the **market** (country, and cities if you only sell in some). Change those and the searches follow within the hour.

There are two kinds of results, both on the **Opportunities** page:

- **Requirements**: someone asks for what you sell (a tender, a request for quotation, a "looking for…" post). Found by the **Opportunity Finder**.
- **Organisations**: companies of the kind that buys what you sell, with their official email and phone from their own website. Found by **Web Scout**.

---

## 1. Sources (Automation → Sources)

**Automatic sources** (one switch, on by default) are built from the offerings and the market: Bing News and Freelancer.com for every offering, plus, with a Serper key, the open web and Google News. Nothing to paste. More words: **Offerings → Finder keywords**.

**Connect a platform**: ready connectors for tender portals (CPPP, Defence eProcurement, state portals) and iDEX. Each runs a test straight away. A site that says *robots.txt does not allow…* or *No items found* can't be read automatically (it blocks bots, needs a login or builds its list with JavaScript); the others keep working.

**Add any platform**: paste the address of any page that lists requirements (a portal, directory page, blog, RSS feed or API) and click **Check**. The app finds the best way to read it and shows how many items match.

**Add a platform with your API key**: IndiaMART enquiries, GNews, NewsAPI, SerpApi (Google Jobs: Indeed, LinkedIn, Naukri, career pages), Freelancer with a token, or a custom API (put `{query}` where the search words go). The key is stored on the server only. **Check every (hours)** keeps free plans inside their limits.

**Google Alerts**: **Add source → Google Alert** suggests alert searches made from your offerings. Create them at google.com/alerts with **Deliver to: RSS feed**, then paste the feed address.

**Save to PlinkMind** button (bookmarklet): for sites that can't be read automatically (LinkedIn, Facebook groups, Upwork), select a post's text while browsing and click the button. It saves the post, shows the match % and writes your reply.

**Not read automatically, on purpose:** LinkedIn, Facebook, Instagram, Upwork, Indeed, Wellfound and Clutch forbid automated reading in their terms. Use the Save button, their official APIs where they offer one, or Google Jobs through SerpApi.

A source that keeps failing shows **Problem** with the reason in plain words. The Health Monitor pauses automatic searches that keep failing and reports your own ones.

## 2. Organisation lists (Automation → Organisation lists)

**Automatic lists from your offerings** (on by default) are built for each offering's customers in your market, and kept up to date every hour:

| Market | Searched with |
|---|---|
| India | The free map (OpenStreetMap) for schools, hospitals, hotels, builders, factories…; Google Maps through Serper for other kinds |
| United States, Canada, Germany, United Kingdom, Australia, UAE | The business directories of that country (below), spread over all of them |
| Other countries | Google Maps through Serper |
| With an Apollo key | Decision makers by job title (from the business profile), once per offering |

Cities: the market's cities, or the 3 main cities of the country when you sell country-wide. At most 9 paid lists (directories and maps), each finding up to 15 businesses every 2 weeks: about 500 Serper requests a month. The free map has no limit. A list you add yourself is never changed; an automatic list you switch off stays off.

**Business directories**: Yelp (US, Canada, UK, Australia), Yellow Pages (US), BBB, YellowPages.ca, Canada411, 411.ca, Gelbe Seiten, Das Örtliche, wlw.de (B2B suppliers), Yell, Thomson Local, FreeIndex, Scoot, True Local, Yellow Pages Australia, dLook, Yellow Pages UAE, Emirates Business Directory. PlinkMind never copies the directory's pages: Google (through Serper) says which businesses are listed there, only the name is kept, and the contact details come from each business's own website. Directories that forbid marketing use (such as the DMCC member directory) are not offered.

**Add a list yourself**: who (e.g. `architects`), where (a city), which offering, and where to look (the free map, a business directory, Google Maps, Apollo). **Import a list (CSV)** for lists you're allowed to use: first row with column names like Name, Company, Email, Website, Title, Phone, City.

**Contacts**: for each organisation the app reads its own website (contact and about pages) for an official email and phone. With a Hunter key it looks one up when the site shows none. Every email is checked: **Verified** (the mailbox exists), **Checked** (published on their own site and the domain receives mail), or dropped. Autopilot only writes to verified and checked addresses.

## 3. Keys (Automation → Organisation lists → Keys)

| Key | Unlocks | Cost |
|---|---|---|
| **Serper** (serper.dev, no card) | Open-web and Google News sources, Google Maps search, all business directories | 2,500 free searches, then paid |
| **Google Places** (console.cloud.google.com → Places API (New)) | Google Maps search directly from Google | Free monthly allowance, card required. Set a daily quota (e.g. 30) so there's never a surprise bill |
| **Apollo.io** (needs a work email account) | Decision makers by job title, with work emails | Search is free; each revealed email uses 1 credit (limit set under Keys) |
| **Hunter.io** | Finds and checks emails when a website shows none | 50 free credits a month (finding = 1, checking = 0.5; limit set under Keys) |

Google Maps' terms only allow keeping the place ID, so nothing else from Google is saved: names, emails and phones come from each organisation's own website.

## 4. Before emailing people abroad

Rules for cold emails differ by country (this is not legal advice): **Canada** (CASL) generally needs consent first; in **Germany** cold B2B email without consent is very risky; the **US and UK** are more permissive but every email needs a clear way to opt out (Autopilot adds one). For those countries you can untick **Autopilot emails the checked ones** on a list and contact them yourself.
