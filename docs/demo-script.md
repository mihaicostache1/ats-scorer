# Demo script: Maya, Daniel and Priya (L-32)

A 10-minute demo of the whole product, told through the three personas of [scope.md](scope.md#3-personas). Anyone on the team can run it from this page alone. It needs about 30 minutes of setup the first time and 5 minutes before each run. Owner: ML/DevOps lead. Depends on B-31 and L-30.

**The story:** Larkfield Software, a 60-person software company, has five open roles. Maya, the recruiter, needs shortlists fast. Daniel, an engineering manager, needs to hire two developers and wants clear reasons. Priya, who runs operations, has to show who can see what, what happened, and that the process is fair. Every candidate is synthetic: no real person's data is in the demo.

**The point to land:** the system ranks and explains, and people decide. No score rejects, hides or contacts anyone.

| Part | Where |
|---|---|
| Demo data (`make demo-data`) | [scripts/demo-data.sh](../scripts/demo-data.sh), [api/scripts/demo_data.py](../api/scripts/demo_data.py) |
| Fallback recording | See [If something goes wrong](#if-something-goes-wrong) |

## What `make demo-data` builds

One organization, **Larkfield Software**:

- **Three users**, one per persona. The password is `DevOnly123!` locally, and the `DEMO_PASSWORD` in `deploy/.env` on the demo VM.

  | Persona | Sign in as | Role | Sees |
  |---|---|---|---|
  | Maya Collins, recruiter | `maya@larkfield.example` | recruiter | Jobs, candidates, ranked lists, CV review, decisions |
  | Daniel Novak, hiring manager | `daniel@larkfield.example` | viewer | Shortlists only, read-only |
  | Priya Nair, admin | `priya@larkfield.example` | admin | Everything, plus the team, the audit log and the fairness report |

- **Five open jobs**, created by Maya: Senior Backend Engineer, Frontend Developer, DevOps Engineer, Data Analyst, Senior Product Manager.
- **300 synthetic candidates** (L-5 generator, seed 42) with PDF CVs in four layouts. Their CVs went through the real upload path, so the worker extracted, parsed, embedded and scored them. Each candidate applied to the job of their own field, if it is one of the five, and to one other job, so every list has strong, middling and weak matches (about 90 applications per job).
- **Maya's decisions** on Daniel's two developer roles:
  - Senior Backend Engineer: the top 4 shortlisted, the first of them moved to Interview, and two low-ranked candidates rejected ("Required qualifications not met", with a note).
  - Frontend Developer: the top 3 shortlisted.
- **The fairness report** published for the active scorer (L-24), for Priya.
- **Dates spread over the last weeks.** Jobs were opened 5 to 7 weeks ago, candidates arrived over the last 4 weeks, and each application is dated at or after its job, so tables and cards don't all read today (`spread_dates` in `demo_data.py`, run after scoring; scores keep the time they were computed). Maya's decisions are dated when you run it.
- **Every CV has its own phone number** (generator 1.0.1), so the duplicate check has nothing to flag: before, phone numbers repeated and about 4 in 10 candidates showed "Possible duplicate". A few names still match each other by name alone.

It's safe to run again: everything is matched by name or email and reused, and decisions are only made on a job without any yet. At the end it prints a table of jobs, the names it shortlisted and rejected, and the logins.

## Setup

Do this once, on your laptop. Once the demo VM (L-30) is set up, it can host the demo instead: see [On the demo VM](#on-the-demo-vm-optional).

### On your laptop

You need Docker running and Node 20.

1. In the repo root `.env`, set `CV_REVIEW_CONFIDENCE_THRESHOLD=0.5`. At the default 0.75, every synthetic CV goes to manual review and nothing is ranked. `make demo-data` stops and says so if you forget.
2. Optionally, scores with the embedding part, as on the VM. Download the model once (`pip install -e "ml/[embeddings]"`, then `python -m ats_scoring.embeddings download`), then add to `.env`:
   ```bash
   ATS_WORKER_BUILD_TARGET=embedding-worker
   ATS_WORKER_EMBEDDING_MODEL_DIR=/models/multilingual-e5-small
   ```
   Without it the demo still works. Scores then come from skills, experience, title and shared words, and the explanation and comparison show the meaning part as "Not computed". The fairness report still describes the scorer with embeddings. For the recording, prefer the model, so it shows the full scorer.
3. Start the back end, then build the data. Leave out `web`: its image uses the mock API.
   ```bash
   docker compose up -d --build postgres redis api worker
   make demo-data
   ```
4. Start the web app against the real API:
   ```bash
   cd web && npm install && NEXT_PUBLIC_MOCK_API=false npm run dev
   ```
   Then open <http://localhost:3000>. The API is on <http://localhost:8000>.

`make demo-data` prints progress while it waits. Measured on 2026-12-08 on an Apple silicon MacBook, with the worker running without the embedding model:

| Step | Time |
|---|---|
| Generating the 300 CVs and 20 jobs | First run only, skipped after that |
| Migrations, organization, users, fairness report, 5 jobs | 4 s |
| 300 uploads and 450 applications, with the worker parsing as they arrive | 1 min 52 s in all (about 0.4 s per CV, 4 at a time) |
| Scoring 450 applications for 5 jobs | 1 s |

With the embedding model, the worker also embeds every CV, so expect it to take longer.

### On the demo VM (optional)

When the VM from [demo-deploy.md](demo-deploy.md#one-time-setup) is running, it can host the demo, at a real HTTPS address and with the embedding model built in. Over SSH, in the repo checkout the deploy uses:

```bash
cd ~/ats-scorer
scripts/demo-data.sh --vm
```

The checkout is the commit that was last deployed, so the script matches the running stack. Then open `https://<demo domain>` and sign in with the `DEMO_PASSWORD` from `deploy/.env` on the VM.

### Troubleshooting the setup

- **`api` and `worker` keep restarting, and their log says `password authentication failed for user "ats_app"`.** Postgres creates the `ats_app` login only when it first sets up an empty data volume, by running `api/scripts/init_app_role.sh`. On Docker Desktop for Mac this can fail with `init_app_role.sh: /bin/sh: bad interpreter: Permission denied` in `docker compose logs postgres`, and Postgres starts without the role. Create it by hand. It keeps any data, and the API and worker recover by themselves:
  ```bash
  docker compose exec -T postgres sh < api/scripts/init_app_role.sh
  ```
- **`Couldn't read the worker's settings` or `The worker keeps restarting`:** run `docker compose logs --tail 20 worker` and look at the last error.

### Five minutes before

- [ ] **Three separate browser sessions**, because each persona needs its own cookies: one normal window, one private window, and a second browser. Sign in as Maya, Daniel and Priya, one per session, and leave each on its starting page (below).
- [ ] In Maya's session, open **Jobs > Senior Backend Engineer > Ranked candidates** and check that it lists candidates and not "Not scored yet".
- [ ] In Priya's session, open **Fairness** and check that it shows a report (the three impact ratios), not "No fairness report has been imported".
- [ ] Zoom the browser to 125% and close notifications. Keep the fallback recording open in a tab.

## The script (10 minutes)

| Time | Who | What |
|---|---|---|
| 0:00–0:45 | | Opening |
| 0:45–4:45 | Maya | Ranked list, explanation, CV correction, decisions |
| 4:45–6:45 | Daniel | Shortlist and side-by-side comparison |
| 6:45–9:15 | Priya | Team, audit log, fairness report, candidate export |
| 9:15–10:00 | | Close |

**Do** is what to click. **Say** is what to say, in your own words.

### 0:00–0:45: Opening

**Do:** start on the sign-in page of Maya's window (signed out), and point at the note under the form, then sign in and show **Overview**.

**Say:** "Larkfield Software has five open roles and about 90 applicants for each. Reading every CV takes days. This tool parses the CVs, ranks the candidates for each job, and explains every score. It is advisory decision support, and one rule shapes the whole product: the system ranks and explains, and people decide. It never rejects or hides anyone by itself, and the note under the sign-in form says so. We'll watch three people use it: Maya the recruiter, Daniel the hiring manager and Priya the admin. Every candidate here is synthetic."

### 0:45–4:45: Maya, the recruiter

1. **Do:** Jobs > **Senior Backend Engineer**. Point at the required and nice-to-have skills and at the **Pipeline**.
   **Say:** "Maya wrote what the role needs. Candidates are matched against these skills, and required ones count more."
2. **Do:** **Ranked candidates**. Point at the three groups (**Ranked**, **Needs manual review**, **Not scored yet**) and at the advisory note.
   **Say:** "About 90 applicants, ranked by fit. The ranking is advice, not a decision. A CV the parser wasn't sure about would sit under Needs manual review, never at the bottom of the list."
3. **Do:** on the top candidate, **Why this score**. Walk down the **Score explanation**: the total, **What each part added**, the matched and missing skills, and the model version.
   **Say:** "Every score says what drove it: these skills matched, these are missing, this much came from experience. The model version is stored with the score, so we can always tell which scorer produced it. The scorer never sees names, contact details, photos, dates of birth or graduation years. They're removed before scoring."
4. **Do:** filter with **Any skill** > a required skill such as `FastAPI`, then **Minimum years of experience** `6`. Then **Clear all**.
   **Say:** "Maya can narrow the list the way she thinks about the role."
5. **Do:** click the name of a candidate around place 5 to 8 to open the profile. Under **CVs**, click **Review**. On **Review parsed CV**, point at the PDF on the left and the fields on the right, then at "The parser was unsure about these". Pick one, compare it with the PDF, correct it (a skill name or a job title), and click **Save corrections**.
   **Say:** "Parsing is never perfect, so Maya checks the extracted profile against the original. Uncertain fields are highlighted. Her correction is stored next to the parser's version, with who changed it and when, and the candidate is rescored."
6. **Do:** back on **Ranked candidates**, use the stage menu in that candidate's row to move them to **Shortlisted**. Then choose **Rejected** on a low-ranked candidate. The dialog asks for a reason: pick **Insufficient relevant experience**, type a short note, and click **Reject *name***.
   **Say:** "Decisions are Maya's. A rejection needs a reason from a fixed list, and every move is logged. The score didn't reject anyone. Maya did, and she said why."

### 4:45–6:45: Daniel, the hiring manager

1. **Do:** switch to Daniel's window. Jobs > **Senior Backend Engineer**. Point out that he has **Shortlist** but no **Ranked candidates**.
   **Say:** "Daniel needs to hire two developers and doesn't want 90 CVs. As a hiring manager he only sees candidates the team has moved forward. That's less personal data in front of fewer people."
2. **Do:** **Shortlist**. Point at the candidate Maya shortlisted a minute ago.
   **Say:** "This is Maya's shortlist, including the candidate she just added, with the stage each one is in."
3. **Do:** tick two or three candidates and click **Compare**. Walk through **Overview**, **Skills**, **Experience** and **Score breakdown**.
   **Say:** "Side by side, Daniel sees why one ranks above another, part by part. He can read everything, but he can't change anything."

### 6:45–9:15: Priya, the admin

1. **Do:** switch to Priya's window. **Team**: point at the three users and their roles. Click **Invite user**, show the role choice, then **Cancel**.
   **Say:** "Priya controls who has access and what each role can do. A hiring manager is read-only and sees shortlists only."
2. **Do:** **Audit log**. Filter by Maya (the first filter, **Anyone**). Open the **Details** of the rejection from a few minutes ago. Point at **Export CSV**.
   **Say:** "Everything Maya just did is here: the correction, the stage moves, the rejection with its reason. Entries can't be edited or removed, and even exporting the log is recorded."
3. **Do:** **Fairness**. Point at the notice ("Evidence on synthetic data, not proof of fairness") and at the model version in **Report details**, then at the three impact ratios of 1.00. Click **Redaction off (comparison only)** and point at the **Gender × age band** card, now 0.74 and below 0.80.
   **Say:** "We test the scorer for bias before it ships. We built candidates with identical qualifications that differ only in name, pronouns and age signals, and we compare how often each group lands on a shortlist. With the personal details removed, as in production, every group gets the same share: an impact ratio of 1.00 against the four-fifths rule's 0.80. Without that redaction, women over 40 would get 74% of the shortlist places of men under 40. That's why the scorer never sees those details. The report names the exact model version it tested, and it is evidence on synthetic data, not proof about real people." (Numbers: [fairness-check.md](ml/fairness-check.md#result-on-hybrid-120-2026-12-01).)
4. **Do:** **Data retention**. Point at **Delete overdue candidates automatically** being off. Then, in another tab, open `<API>/api/v1/candidates/<id>/export`, taking `<id>` from the address of any candidate profile (`/candidates/<id>`).
   **Say:** "Candidates are kept for a set time, and automatic deletion is off, so the daily run only reports who is overdue. When a candidate asks what we hold on them, Priya exports it in one request: profile, CVs, applications, scores and decisions. Export and permanent deletion are API-only for now."

### 9:15–10:00: Close

**Say:** "Maya got a ranked, explained list and kept every decision her own. Daniel saw only what he needed. Priya can show who did what and that the scorer treats groups equally. Known limits: the fairness test uses synthetic candidates, so a check on real hiring data is still needed. Some admin tasks are API-only for now. And the scorer only sees what's in the CV, which can still correlate with personal traits. That's why people decide."

## If something goes wrong

**Switch to the fallback recording** whenever a step fails and can't be fixed in 30 seconds. Say "Let me show you the recorded run of this part", jump to that part, then return to the live demo at the next persona.

- **Recording:** *add the link here once it is recorded.* The script for it is the [walkthrough video guide](walkthrough-video.md) (about 6½ minutes, one take per person).
- **The ranked list says "Not scored yet":** the worker is still busy, or was restarted. Wait a minute and reload.
- **Sign-in fails after a few tries:** sign-in backs off after repeated failures. Use a session you signed in before the demo.
- **Fairness says "No fairness report has been imported":** run `make demo-data` again (or `scripts/demo-data.sh --vm`). It imports the report and leaves everything else as it is.
- **A live correction or rejection went wrong:** carry on. It's synthetic data, and the audit log will show it honestly.

### Recording the fallback

Record a full rehearsal, following this script, after `make demo-data` on your laptop (or on the VM, once it is set up):

1. Use a 1440×900 window at 125% zoom, with notifications off and no bookmarks bar.
2. On macOS, press Cmd+Shift+5 and choose *Record Selected Portion* over the browser, with the microphone on if you narrate.
3. Record one take per persona, so you can jump straight to the part that failed. Keep each under 4 minutes.
4. Store the files on the team's shared drive, not in the repo (they're large), and put the link in **Recording** above.

## Resetting

Changes made live (a correction, a move, a rejection) stay, and the next demo still works with them. `make demo-data` doesn't redo decisions on a job that already has some.

For a clean slate on a laptop, `docker compose down -v` deletes **all** local data, then run the [setup](#on-your-laptop) again. On the shared demo VM, don't reset: carry on with the data as it is.

## Limits

- **Candidate export and permanent deletion** have API endpoints but no buttons yet. Retention has a screen (**Data retention**) but its automatic deletion is off in the demo.
- **The pipeline board (F-31)** is not part of this script. If your build has it, the [video guide](walkthrough-video.md#2-maya-the-recruiter-030315) has an optional 20-second step for it.
- **Synthetic data only.** The demo is public to whoever has the link, so never upload a real CV to it ([demo-deploy.md](demo-deploy.md#limits-and-follow-ups)).
