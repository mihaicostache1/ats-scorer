# Walkthrough video guide (F-32)

A script for recording the final walkthrough of ATS Scorer: about **6½ minutes**, three people, one story. It is the short cut of the 10-minute [demo script](demo-script.md): same data, same personas, same order, with less talk and no live typing of anything long. Follow this page and you should not have to read the demo script during the take.

**The point to land, in the first and the last 30 seconds:** the system ranks and explains, and people decide. A score is advisory decision support. It never rejects, hides or contacts anyone.

Every candidate on screen is synthetic. Say so once, at the start.

## Before you record

Do this once per recording day.

- [ ] **A fresh demo stack**, so the data looks as designed: no leftovers, dates spread over the last weeks, no false "Possible duplicate" badges. `docker compose down -v` (**deletes all local data**), then the [setup](demo-script.md#on-your-laptop). With the embedding model if you can (the explanation then shows "Similarity of meaning" computed, not "Not computed").
- [ ] **The web app built with the demo flag**: `NEXT_PUBLIC_MOCK_API=false NEXT_PUBLIC_DEMO_DATA=true npm run build`, then `npm run start`. It puts the "Demo data" strip on every page and the demo line under the sign-in form. (`npm run dev` works too, but it is slower and shows Next.js overlays on errors.)
- [ ] **Three separate browser sessions**, one per person: a normal window (Maya), a private window (Daniel), and a second browser (Priya). Sign in to each ahead of time **except** Maya's, which you sign into on camera. Leave Daniel on Jobs and Priya on Overview.
- [ ] **Screen**: a 1440 × 900 window, browser zoom 125%, light theme, no bookmarks bar, no extensions showing, notifications off (Do Not Disturb), desktop icons hidden. Record the browser window only, not the whole display.
- [ ] **Sound**: a headset or a desk microphone in a quiet room. Do a 10-second test and play it back.
- [ ] **Open in tabs, not yet visited**: nothing. The script goes through the app's own navigation, so the video also shows where things are.
- [ ] **Rehearse once all the way through.** The rejection and the CV correction change data: a second take on the same data finds the candidate already moved (see [Retakes](#retakes)).

## Shot list

**Do** is what to click. **Say** is the voice-over: read it as written or put it in your own words, but keep the three rules in it: say *advisory*, say *people decide*, never say a score "passes", "fails" or "has a chance". Times are targets.

### 1. Cold open: the sign-in page (0:00–0:30)

**Do:** Maya's window, signed out, on `/login`. Slowly point at the left panel ("People decide."), then at the note under the form, then at the Demo data strip at the top.

**Say:** "This is ATS Scorer, a tool that helps a hiring team read CVs. It ranks the candidates for a job and explains every score. It is advisory decision support: a person reads every CV and makes every decision, and no score rejects, hides or contacts anyone. Everything you'll see is synthetic: Larkfield Software is a made-up company with 300 made-up candidates."

### 2. Maya, the recruiter (0:30–3:15)

1. **Do:** sign in as `maya@larkfield.example` (type the email, then the password into its masked field). Stay a moment on **Overview**: five open roles, 300 candidates.
   **Say:** "Maya is the recruiter. Larkfield has five open roles and about 90 applicants for each."
2. **Do:** **Jobs** > **Senior Backend Engineer**. Point at the required skills and the Pipeline counts on the right.
   **Say:** "Maya wrote what the role needs. Candidates are matched against these skills, and required ones count more."
3. **Do:** **Ranked candidates**. Pause on the advisory note, then scroll to the first rows.
   **Say:** "About ninety applicants, ranked by fit for this job. The note says what the ranking is: advice. It can be wrong and it does not reject anyone."
4. **Do:** on the top candidate, **Why this score**. Scroll the panel: the five parts, matched and missing skills, the model version. Close it.
   **Say:** "Every score says what drove it: these skills matched, these are missing, this much came from experience. The model version is stored with it. The scorer never sees names, photos or dates of birth; they are removed before scoring."
5. **Do:** filter **Required skill** to a required skill, set **Minimum years of experience** to `6`, then **Clear all filters**.
   **Say:** "Maya can narrow the list the way she thinks about the role."
6. **Do:** open the candidate in about fifth place. Under CVs, **Review**. Point at the PDF on the left and the fields on the right, at a field the parser was unsure about, correct it, **Save corrections**.
   **Say:** "Parsing is never perfect, so Maya checks it against the original. Her correction is kept next to the parser's version, with who changed it and when, and the candidate is rescored."
7. **Do:** back on the ranked list, use the stage menu of that candidate to move them to **Shortlisted**. Then pick a low-ranked candidate, choose **Rejected**, pick the reason **Insufficient relevant experience**, add a short note, and confirm.
   **Say:** "Decisions are Maya's. A rejection needs a reason from a fixed list, and every move is logged. The score didn't reject anyone. Maya did, and she said why."

> **If the pipeline board (F-31) is in your build,** add 20 seconds here: open **Pipeline**, drag a candidate onto Shortlisted, then use the **Move** menu on another card. **Say:** "The same decisions on a board. Hired and Rejected are final, so those cards are locked." Don't reject anyone on the board in the same take as step 7.

### 3. Daniel, the hiring manager (3:15–4:15)

1. **Do:** Daniel's window. **Jobs** > **Senior Backend Engineer**. Point at the header buttons: there is **Shortlist** but no **Ranked candidates**.
   **Say:** "Daniel needs to hire two developers and doesn't want ninety CVs. As a hiring manager he sees only candidates the team has moved forward: less personal data in front of fewer people."
2. **Do:** **Shortlist**. Point at the candidate Maya just shortlisted.
   **Say:** "This is Maya's shortlist, including the candidate she just added, with the stage each one is in."
3. **Do:** tick two candidates, **Compare**. Scroll through Overview and Score breakdown.
   **Say:** "Side by side, Daniel sees why one ranks above another, part by part. He can read everything and change nothing."

### 4. Priya, the admin (4:15–6:00)

1. **Do:** Priya's window. **Team**: the three users and their roles. **Invite user**, show the role choice, **Cancel**.
   **Say:** "Priya controls who has access. A hiring manager is read-only and sees shortlists only."
2. **Do:** **Audit log**. Choose the actor **Maya Collins** and the action **Stage changed**. Open **Details** on the rejection. Point at **Export CSV**.
   **Say:** "Everything Maya just did is here, with the reason for the rejection. Entries can't be edited or removed, and even exporting the log is recorded."
3. **Do:** **Fairness**. Point at the notice ("Evidence on synthetic data, not proof of fairness"), then the three ratios of 1.00. Click **Redaction off (comparison only)** and point at the Gender × age band card, 0.74.
   **Say:** "We test the scorer for bias before it ships, on candidates with identical qualifications that differ only in name, pronouns and age signals. With personal details removed, as in production, every group gets the same share. Without the removal, women over forty would get 74 percent of the shortlist places of men under forty. That's why the scorer never sees those details. This is evidence on synthetic data, not proof about real people."
4. **Do:** **Data retention**. Point at "Delete overdue candidates automatically" being off.
   **Say:** "Candidates are kept for a set time. Automatic deletion is off, so the daily run only reports who is overdue. Exporting everything held on one candidate, and deleting them for good, are API-only for now."

### 5. Close (6:00–6:30)

**Do:** go back to the public home page (`/`) and scroll to the footer, so the advisory note stays on screen for the last sentence.

**Say:** "Maya got a ranked, explained list and kept every decision her own. Daniel saw only what he needed. Priya can show who did what and how the scorer treats groups. The limits: the fairness test uses synthetic candidates, so a check on real hiring data is still needed; some admin tasks are API-only; and the scorer only sees what's in the CV, which can still correlate with personal traits. That's why people decide."

## Retakes

The rejection, the correction and the shortlisting stay in the data. For another full take:

- **Quick:** use a different candidate and a different rejected one (the script says "around fifth place" and "low-ranked", not a name). Daniel's shortlist then shows two additions; say "the candidates she just added".
- **Clean:** `docker compose down -v`, rebuild with the [setup](demo-script.md#on-your-laptop) (about 5 minutes with the model), and refresh the sessions.

Record **one take per person** (the 4 parts above) and join them afterwards. A mistake then costs one minute, not six.

## After recording

- **Trim** the silences at the start and end and between sections; keep clicks and pauses on screen long enough to read (about 2 seconds on a new screen).
- **Captions**: add them. Use the *Say* lines as the transcript, and check that numbers (1.00, 0.74, 74 percent) read as on screen. Captions are part of accessibility here, not an extra.
- **Export**: 1080p, H.264, 30 fps, AAC audio at about −16 LUFS, MP4. A 6½-minute take at that setting is about 100 to 200 MB.
- **Check** the video for: no password typed in the open (the password field is masked, but check the frame), no real email address, no browser tabs or bookmarks from your own life, no notification pop-ups.
- **Store** it on the team's shared drive, not in the repo (it's large), set the link to "anyone with the link can view", and open the link in a private window to check it plays.
- **Link it** under **Recording** in [demo-script.md](demo-script.md#if-something-goes-wrong), which is also the fallback when a live step fails (issue [#119](https://github.com/mihaicostache1/ats-scorer/issues/119)), and in the README if the team wants it there.
