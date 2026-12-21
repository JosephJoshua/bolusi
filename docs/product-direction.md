# Product direction and roadmap

Bolusi is an offline-first ERP for a phone-repair franchise in West Papua,
Indonesia: roughly 10 stores today, with an ambition to support about 100 and,
after proving the product in our stores, offer multi-tenant SaaS. There is no
fixed SaaS launch deadline. The aim is to connect repairs, goods, money and people
so owners can understand what happened without reconstructing it from paper and
WhatsApp.

This carries forward the earlier product discussions. It is a living direction,
not a promise to build every idea. The owner explicitly wants Claude to challenge and refine each scope when
it becomes the next implementation request. Existing ideas provide a starting
point for that conversation.

## Who and what we design for

- Main owners, store owners, managers, cashiers, technicians, purchasers, drivers
  and accountants, with configurable roles and store-scoped access.
- Staff with limited technical experience using shared, low-end phones. Fast
  individual PIN switching, clear attribution, large controls and little typing.
- Unreliable connectivity and long power outages. Routine store work must survive
  offline use; sync status and stale information must be understandable.
- Android and iOS as first-class targets, with Bahasa Indonesia and English.
  Windows counter PCs get an Electron desktop app from the first repair slice.
  A back-office web app (2026-12-13) serves owners, Manajer and a bookkeeper away
  from the store: the PC app's screens and offline core in a browser tab, holding
  only that person's data, A4/PDF printing (shelf labels on A4 sheets), browser
  notifications for owners who only use the web (both owner decisions
  2026-12-16), and an owner's approval before a non-owner's new browser is let
  in.
- Auditable business events, recoverable mistakes and honest evidence. Stock and
  money must reconcile; signatures and location alone do not prove a human claim.
- Simple workflows for shop staff, with deeper financial and operational views
  available to the people who need them.

## Release plan

Decided by the owner on 2026-11-28, replacing the October repair-first staging: build
every agreed module fully, then release them together. No feature is scoped as "for now,
later in another module".

| Stage             | Contents                                                                                                                            | Standing (2026-12-21)                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **First release** | Repairs, stock, purchasing, transfers and Gudang, POS, Kas, payroll and attendance, bookkeeping, reports, chat, AI, web back office | Built and being improved. Not released: hosting, store accounts and signing are still the owner's to set up |
| **Undecided**     | Wholesale delivery and its GPS services, direct EDC terminals, pulsa and e-wallet top-ups                                           | Ideas; each needs a scope discussion first. Pulsa was deferred on 2026-12-10                                |
| **SaaS**          | Tenant onboarding, configuration, billing and support for other businesses                                                          | Long-term ambition without a date                                                                           |

What each module does is in [product scope](product-scope.md).

## The wider product we discussed

The linked references preserve the detailed earlier ideas, examples, UI flows,
edge cases and questions. Their old priority labels are not release commitments.

| Area                     | Direction to carry forward                                                                                                                                                                                                                                     | Discussion reference                                                  |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Repair                   | One-sitting intake/diagnosis/quote; device evidence and lookup; auditable pricing; queue and assignment; parts use; QC; handover; warranty; abandoned-device handling; paper copies and customer communication.                                                | [Repair](product-reference/PRD-001-repair-lifecycle.md)               |
| Inventory and purchasing | Store catalogs, tier/volume prices, catalog copying, stock movements/counting/adjustments, supplier orders/returns, cross-store procurement, customer returns and barcodes. Repair needs a subset now; broader catalog and retail functionality is later.      | [Inventory](product-reference/PRD-002-inventory.md)                   |
| Finance                  | Accounting generated from business actions; simple owner views; repair payments and supplier balances first. Later ideas include B2B receivables, cash reconciliation, full accrual accounting, accountant mode and consolidated reports.                      | [Finance](product-reference/PRD-003-financial-accounting.md)          |
| AI assistant             | Natural-language queries, read-only default, permission-bound actions with previews and explicit confirmation, appropriate reversals, bulk work, knowledge/memory, proactive insights and cost controls. Agreed scope and budgets: [AI features](ai.md).       | [Agent mode](product-reference/PRD-004-agent-mode.md)                 |
| Owner reporting          | Store health and comparisons; repair, inventory, financial and staff reports; drill-down to transactions; understandable stale/offline data; potential anomaly review and exports. Predefined business questions, rather than a custom BI system.              | [Reporting](product-reference/PRD-005-owner-reporting.md)             |
| Retail and wholesale POS | Fast scan/search checkout, customer-tier and volume pricing, controlled discounts, split payments, B2B credit, receipts, voids/returns, shift reconciliation and shareable wholesale catalog ordering. Repair payment stays in the repair journey.             | [POS](product-reference/PRD-006-pos.md)                               |
| Attendance               | Employee records, clock-in/out with photo/location, schedules/lateness, presence, corrections, leave and history. Payroll is its own module.                                                                                                                   | [Attendance](product-reference/PRD-007-hr-attendance.md)              |
| Wholesale delivery       | Runs/manifests, address capture, driver assignment/navigation, proof of delivery, cash collection, failures and end-of-run goods/cash reconciliation. Deliver wholesale goods, not repaired phones.                                                            | [Delivery](product-reference/PRD-008-delivery.md)                     |
| Location and evidence    | Shared location/geofence services for attendance, delivery and evidence; honest accuracy and stale-location handling; delivery-run tracking, appropriate alerts and retention/privacy choices. Location is evidence to assess, not an automatic fraud verdict. | [GPS and evidence](product-reference/PRD-009-gps-antifraud.md)        |
| Internal chat            | Conversations attached to repair/business records, organization-based groups, offline send, notifications and search; polls were an idea to validate. Employees only; assess whether a narrow record thread offers enough value over WhatsApp.                 | [Chat](product-reference/PRD-010-chat.md)                             |
| Identity and access      | Individual attribution on shared devices, owner-configurable granular permissions, scoped roles, device enrollment/revocation, multi-store access and strict tenant isolation. V1 includes owner-facing permission administration and approval rules.          | [Auth and permissions](product-reference/PRD-011-auth-permissions.md) |
| Platform and growth      | Durable offline actions, sync/conflict visibility, media, printing, translations, notifications and eventual onboarding. Extend existing foundations when a selected business workflow needs it.                                                               | [Platform](product-reference/PRD-012-platform-core.md)                |

Buying and reselling used phones is not wanted.

## Boundaries and conditional ideas

These stay excluded unless the owner explicitly revisits them: vouchers, store credit,
loyalty points, voice input/messages, delivery of repaired phones, facial
recognition/behavioral analysis and custom BI/query builders. Their absence is
deliberate, not an invitation to fill gaps. PPN and e-Faktur are out too: the business
is not PKP (2026-12-10).

Per-user notifications/preferences and profile-photo management were later
ideas. Tenant onboarding, billing-related suspension and consented support access
belong to SaaS scoping. Storage retention/snapshots and signing-key rotation need
measured workload or concrete operational requirements. These are remembered
considerations, not a queue of preventative infrastructure tasks.

## How to start each scope with Claude

When the owner says to implement a new scope, first read this direction, the
applicable current decisions and the relevant reference sections. Briefly state
what was previously discussed, what already exists, and what remains undecided.
Then **grill the owner on the consequential choices**: ask focused questions in
small rounds, use concrete shop scenarios, challenge contradictions and ask
whether proposed complexity earns its place.

Cover the intended user/outcome, the smallest useful boundary, exceptions and
approvals, offline/sync behavior, stock/money/evidence consequences, and what would
make the result acceptable. Bring relevant provider/hardware/cost choices into
that conversation. Recommend simpler alternatives where useful; do not treat an
old “Must” or target metric as a fresh approval.

Summarize the resulting scope and explicitly record changes to earlier decisions
in a short repository note or the relevant current scope document. Once the
material choices are settled and implementation is authorized, proceed without
repeatedly reopening them. Routine fixes and implementation details do not need
a new discovery interview.

## Sources and precedence

The broader ideas come from the original twelve PRDs, recovered from Git at `06b063b`.

For product intent, latest explicit owner decisions take precedence over current
scope notes, which take precedence over earlier proposals. Keep the notes aligned
after a decision. For what is actually implemented or verified, inspect code and
executed checks; neither a roadmap nor Project memory establishes completion.
