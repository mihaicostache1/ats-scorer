# Candidate notice template

**Notice version: `1.0`**

> **This is a template, not legal advice.** It was drafted by the project team with AI assistance and has not been reviewed by a lawyer. Before an employer uses it with real candidates, a qualified person must check it against the rules of their market (see [privacy-ethics-checklist.md](privacy-ethics-checklist.md#rules-to-check-for-your-target-market)) and fill in every placeholder.

## For the team: how to use this file

- **Placeholders** are written `{{LIKE_THIS}}`. Each one is listed in [Placeholders](#placeholders) below. Replace every one before the notice is shown to anyone.
- **Version.** The version above is the exact value to store in `notice_version` on the candidate record (US-02). When a recruiter adds a candidate, they record the version of the notice that candidate saw.
- **Changing the notice.** Any change a candidate could notice (wording, what the tool looks at, contact, retention) needs a new version: `1.0` becomes `1.1` for a clarification and `2.0` for a change in what is processed or why. Add a row to the [Version history](#version-history) and keep older versions in git, so the text behind a stored `notice_version` can always be found.
- **What the text describes** matches scorer `hybrid-1.x` ([hybrid-scorer.md](ml/hybrid-scorer.md), [redaction.md](ml/redaction.md)). If the scorer starts using a new kind of input, update "What the tool looks at" and bump the major version.
- **New York City.** If any role is in New York City, Local Law 144 also requires a published bias-audit summary and notice at least 10 business days before the tool is used. Keep the optional block marked *NYC* and fill it in. Otherwise delete it.

---

## Notice to candidates: how we use an automated tool in recruitment

*{{EMPLOYER_NAME}} · Notice version 1.0 · Effective {{EFFECTIVE_DATE}}*

### In short

When you apply for a role at {{EMPLOYER_NAME}}, we use a software tool to help our recruiters sort applications. The tool suggests an order and explains its suggestion. **It does not make decisions.** A person reads your application and decides every next step. You can ask for your application to be assessed by a person only, without the tool, and that will not count against you.

### What the tool does

The tool compares your CV with the job description and gives each application an advisory score from 0 to 100, with a short explanation (for example, "has 4 of 6 required skills"). Recruiters use it to decide which applications to read first.

The tool **does not**:

- reject, hide or contact anyone. Every application stays visible to the recruiter, whatever its score;
- move a CV it could not read properly to the bottom. Those CVs are marked for a person to check;
- make any decision on its own. Every rejection is made by a named recruiter.

### What the tool looks at

From your CV and the job description:

- **Skills:** which of the job's required and nice-to-have skills your CV mentions;
- **Experience:** your total years of work experience compared with what the job asks for;
- **Job titles:** how close your current and past job titles are to the role;
- **Overall content:** how similar the content of your CV is to the job description, measured by a language model and by word overlap.

Before your CV is scored, the tool removes your **name, contact details, street address, photo, date of birth and age, graduation years and other dates, and gendered words and titles**. It keeps only your city or region and country. It does **not** try to work out your gender, age, ethnicity or any other personal characteristic, and it does not analyse photos, video, voice, emotions or personality.

We do not collect information about you from social media or other sources. We only use what you send us {{OTHER_SOURCES_IF_ANY}}.

**Limits we know about.** Removing personal details reduces the risk of bias but does not remove it completely. Things like the names of schools and employers can still be linked to personal background. This is one reason why a person always makes the decision.

### Asking for a human-only assessment

You can ask for your application to be assessed by a person without the tool, at any time before a decision on your application. To do so:

1. Email {{CONTACT_EMAIL}} with the subject "Human-only assessment", giving your name and the role you applied for. {{OTHER_CHANNEL_IF_ANY}}
2. We will confirm within {{CONFIRMATION_DAYS}} working days.
3. From then on, recruiters will assess your application without seeing a score for it.

Asking for this will not affect how your application is judged.

*NYC (only for roles in New York City):* We use an automated employment decision tool for {{NYC_ROLES}}. The most recent independent bias audit was on {{AUDIT_DATE}}, and its summary is published at {{AUDIT_SUMMARY_URL}}. The job qualifications and characteristics the tool uses are listed above. To ask for another selection process or a reasonable accommodation, contact {{CONTACT_EMAIL}}. Information about the type of data collected, its source and our retention policy is {{NYC_DATA_INFO}}.

### Your other rights

You can ask us to:

- give you a copy of the information we hold about you;
- correct information that is wrong;
- delete your information. We then permanently delete your profile, CV files, the data extracted from them, and your scores. A log entry stays to record that a deletion happened, but it contains no CV content or contact details;
- explain how the score for your application was produced.

Send these requests to {{CONTACT_EMAIL}}. We answer within {{RESPONSE_DEADLINE}}. If you are unhappy with our answer, you can complain to {{SUPERVISORY_AUTHORITY}}.

### How long we keep your data

We keep your application and CV for **{{RETENTION_PERIOD}}** after the recruitment process for the role closes. Then we delete it, unless you have agreed separately to stay in our talent pool for future roles. You can withdraw that agreement at any time, and we will then delete your data.

Backups of our systems are kept for up to **{{BACKUP_RETENTION}}** and are then overwritten. A deletion request is not applied to old backups directly. If a backup is ever restored, we delete your data again before the system is used.

### Who is responsible

{{EMPLOYER_LEGAL_NAME}}, {{EMPLOYER_ADDRESS}}, decides how your data is used in this process. Questions about this notice: **{{CONTACT_NAME_OR_ROLE}}**, {{CONTACT_EMAIL}}. {{DPO_CONTACT_IF_ANY}}

We process your data in order to {{LAWFUL_BASIS}}.

---

## Placeholders

| Placeholder | What to put there |
|---|---|
| `{{EMPLOYER_NAME}}` | The name candidates know the employer by |
| `{{EMPLOYER_LEGAL_NAME}}`, `{{EMPLOYER_ADDRESS}}` | Legal entity and registered address |
| `{{EFFECTIVE_DATE}}` | The date this version is first shown to candidates |
| `{{CONTACT_NAME_OR_ROLE}}` | The named person or role that answers requests (checklist §5) |
| `{{CONTACT_EMAIL}}` | A monitored inbox, not a personal one |
| `{{OTHER_CHANNEL_IF_ANY}}` | A form or postal address, or delete |
| `{{DPO_CONTACT_IF_ANY}}` | Data protection officer, if the employer has one, or delete |
| `{{CONFIRMATION_DAYS}}` | How fast a human-only request is confirmed, for example 5 |
| `{{RESPONSE_DEADLINE}}` | For example "one month" under GDPR. Check local rules |
| `{{SUPERVISORY_AUTHORITY}}` | The data protection authority for the market, with a link |
| `{{RETENTION_PERIOD}}` | The organization's setting (US-19). Proposed default: 6 months |
| `{{BACKUP_RETENTION}}` | How long the hosting provider keeps backups. Check the current plan |
| `{{LAWFUL_BASIS}}` | For example "take steps at your request before entering into a contract (GDPR Art. 6(1)(b))". Have this checked |
| `{{OTHER_SOURCES_IF_ANY}}` | For example "and what a referrer or recruitment agency sends us with your agreement", or delete |
| `{{NYC_*}}`, `{{AUDIT_*}}` | Only for New York City roles. Otherwise delete the *NYC* block |

## Version history

| Version | Date | Change |
|---|---|---|
| 1.0 | 2026-11-29 | First template (L-22). Describes scorer `hybrid-1.x` |

*Reviewed by: ________________ Date: ____________*
