# Stay Ahead

A semester planner and accountability tracker for college students: deadlines, grade goals, absence limits and calendar reminders all in one place.

## How it's built

- `public/`: the website, in plain HTML, CSS and JavaScript. There are no frameworks and no build step. Three pages share one menu (a bottom tab bar on phones), one footer, `style.css` and `app.js`:
  - `index.html`: **Today** (the problem statement, then what's due soon, warnings, today's schedule and a quick "+ Add"). A first-time visitor is asked one thing: paste a Canvas link, upload a syllabus, or skip.
    **Reminders** are at the bottom of Today: the night before something is due, at a time the student picks, the browser shows a notification listing what's due tomorrow. Browsers only allow this while the site is open in a tab (or installed as an app), so the calendar file download also gives each deadline a night-before alarm at the same time. `sw.js` only shows those notifications and caches nothing.
  - `calendar.html`: **Calendar** (deadlines, class times and linked-calendar events, as a month, week or day view; download everything as one .ics file, with class times as weekly repeating events)
  - `classes.html`: **Classes** (one card per class with grade, goal and absences; class setup and syllabus upload; linked calendars; backup)
  
  `deadlines.html`, `grades.html`, `absences.html` and `apps.html` only redirect, so old links keep working. The `data-page` attribute on each page's `<body>` tells `app.js` which section to show.
- `src/worker.js`: a small Cloudflare Worker. It serves the website and adds two endpoints:
  - `POST /api/syllabus` reads an uploaded syllabus with Cloudflare Workers AI and sends back the class name, grade weights, absence policy, weekly class times and due dates. Class times are cleaned up by `src/meetings.js`.
  - `POST /api/calendar` fetches a calendar link (an iCal/.ics feed) and sends back its events. Browsers can't read other sites' feeds directly, so the Worker does it. The feed is read with `src/ical.js` (time zones and repeating events included). Canvas assignments become deadlines; everything else shows on the calendar. Connected links are saved in the visitor's browser and refreshed when the site is opened, at most every 2 hours.
- `tests/`: tests for the calendar reader and class-time cleanup. Run `node --test tests/*.test.mjs` (Node 22 or newer).
- `wrangler.jsonc`: tells Cloudflare how to deploy the two parts above.

Each visitor's data is saved only in their own browser (localStorage), so nothing is shared between users. To move data to another device, use **Export backup** and **Import backup**. Syllabi sent to `/api/syllabus` and calendar links sent to `/api/calendar` are read and then discarded. Nothing is stored on the server.

## Deploy on Cloudflare Workers (from GitHub)

These steps assume the Worker is already connected to this GitHub repository.

1. **Match the name.** In `wrangler.jsonc`, `"name"` must be exactly your Worker's name in the Cloudflare dashboard (**Workers & Pages**). It's also the first part of your `.workers.dev` address.
2. **Check the build settings.** In the dashboard, open the Worker and go to **Settings → Build**:
   - **Build command:** leave empty.
   - **Deploy command:** `npx wrangler deploy`
   - **Root directory:** `/`
3. **Push to `main`.** Cloudflare deploys automatically. The Workers AI connection (`"ai": { "binding": "AI" }`) is set in `wrangler.jsonc`, so there's nothing to click.
4. **Test it.** On the live site, open **My Classes**, choose **Add a class**, then **Upload syllabus**.

### Free usage

Workers AI includes a free daily allowance that resets every day. You can see how much has been used in the Cloudflare dashboard under **AI → Workers AI**. On the free Workers plan, syllabus reading stops working for the rest of the day once the allowance is used up. Everything else on the site keeps working.

To change the AI model, edit `MODEL` at the top of `src/worker.js`.

## Try it locally

- **Website only:** open `public/index.html` in a browser. Syllabus upload won't work this way, but everything else will.
- **With syllabus reading:** run `npx wrangler dev`. It needs a Cloudflare login, because the AI runs on Cloudflare.
