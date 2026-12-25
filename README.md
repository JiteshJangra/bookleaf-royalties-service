# BookLeaf Royalties

An author royalty dashboard and automated statement-drafting system built for the BookLeaf technical assignment.

## Application

- [Bubble development app](https://bookleaf-royalties-31226.bubbleapps.io/version-test/index)
- [Render service readiness](https://bookleaf-royalties-service.onrender.com/ready)
- [Backend source](https://github.com/JiteshJangra/bookleaf-royalties-service)

The Bubble URL is the development version. Author and admin test credentials are supplied separately to the reviewer. The app saves drafts for review and does not send email.

## Architecture

Bubble manages login, privacy rules, records and the interface. The Render Docker service hosts n8n and a small Node.js gateway. n8n groups and validates the ledger, calls Groq for wording, and assembles the statement. Bubble saves the result in the Notification Log.

```text
Bubble → authenticated Render POST /statement → internal n8n webhook
       ← result through the gateway ← n8n → Groq API
```

The gateway keeps the n8n webhook and model proxy on the container's loopback interface. An internal callback with a one-time nonce returns the result to the waiting gateway. The gateway returns it to Bubble's original API Connector action. Bubble checks the request ID, status and body before saving the result. This synchronous relay avoids requiring a separate public Bubble Data API callback.

## Data model

The supplied snapshot contains 10 authors and 18 books.

| Type | Purpose |
| --- | --- |
| User | Login, role and link to the author's record |
| Author | Source ID, name, contact details, city and summary totals |
| Book | Author reference, title, ISBN, genre, stage, MRP, publication date, print partner and platforms |
| Royalty | Book and owner references, copies sold and earned royalty |
| Payout | Book and owner references, paid amount and last payout date |
| Notification | Author, request ID, status, timestamp, draft and error |

Separate types keep book and payout records linked without repeating author details. The source is a cumulative snapshot, so the payout date represents the last known payout. It does not provide a complete transfer history or platform-level sales breakdown. Owner privacy rules restrict authors to their linked records. Admins can review all authors and notifications.

## Royalty rules

- Pending equals earned minus paid. The supplied earned values already represent the author's share.
- BookLeaf's policy gives authors 80% of net profit after printing, platform commission and shipping.
- Royalties are processed quarterly within 45 days of quarter end. Balances below ₹1,000 roll over.
- A published book with a pending balance is flagged for review after 90 days from its last payout, or publication if it has never been paid.
- In-production books appear as status updates without invented sales or earnings.

## Integration and AI

The Bubble API Connector sends `author_email`, `request_id` and a formatted `ledger` to `POST /statement`. The private `X-BookLeaf-Key` header authenticates the request. The request ID is the Notification's unique ID. Sending the full ledger avoids a separate Bubble Data API read.

The workflow groups records by book and reconciles amounts in integer paise. Groq receives fixed writing instructions and six numeric aggregates, without author names, contact details, titles or IDs. It returns an opening, transition and closing as JSON. Code adds the verified names, figures, dates, stages and policy guidance. It checks model text before accepting it.

## Failure handling

Invalid ledgers follow the failure branch. Model errors or rejected wording produce a Failed result. Bubble records failures and timestamps and uses a timeout for abandoned processing jobs. Duplicate checks and a short cooldown reduce repeated requests. These checks are best effort; a production system would benefit from a persistent queue and atomic idempotency keys.

Free Render services can sleep after inactivity and take time to start. Groq has rate limits. Keep an admin tab open while the app dispatches queued work. Do not publish the internal n8n webhook or commit secrets.

## Testing

1. Log in as an author and check that only their books and totals appear. Repeat with another author.
2. Log in as an admin. Search and filter the directory, then open an author's details.
3. Generate one draft. Check the newest Notification for Success, matching totals and a completion timestamp.
4. Run bulk processing for authors with pending balances. Check each eligible author's newest result and review any failures before retrying.
5. Compare the n8n workflow output with the saved Bubble draft. A successful HTTP response alone does not establish a successful draft.

