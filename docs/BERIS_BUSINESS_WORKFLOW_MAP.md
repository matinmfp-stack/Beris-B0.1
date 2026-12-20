# Beris V2.0 — Business Workflow Map

## 1. Sales-to-Delivery & Collection
`Sales Order (draft — zero stock impact)` → `Explicit Inventory Reservation (reserved_qty ↑, stock_qty unchanged)` → `Partial/Full Delivery Dispatch (reserved_qty ↓, stock_qty ↓, inventory_movements logged)` → `Proof of Delivery (PoD)` → `Sales Invoice` → `Independent Mixed Settlement & Allocation` → `Reversal (balanced reversing journal if needed)`.

## 2. Procurement-to-Payment (P2P)
`Purchase Requisition (PR)` → `Segregated Approval (requester ≠ approver)` → `Purchase Order (PO — zero stock impact)` → `Goods Receipt Note (GRN — accepted → stock_qty, quarantined → quarantined_qty + QC, damaged → damaged_qty)` → `Quality Inspection Release` → `Supplier Invoice` → `Three-Way Match (PO + GRN + Invoice uniqueness enforced)` → `Settlement & Allocation`.

## 3. Customer Return & Quarantine QC
`Customer Return (RET)` → `quarantined_qty ↑ + pending quality_inspections (sellable stock_qty unchanged)` → `QC Resolution (healthy → stock_qty, damaged → damaged_qty)`.

## 4. Treasury & Multi-Signal Bank Reconciliation
`Bank/Cash/Petty-Cash Account` → `Statement Import` → `Multi-Signal Reconciliation Engine (amount+direction +40, date exact +25 / <=3d +15, ref +25, counterparty +10; threshold >=55; duplicate match prevented)` → `Controlled Reversal to unmatched`.

## 5. Payroll Accounting & Maker-Checker
`HR Payroll Preparation (draft)` → `Accountant Review` → `Approval (non-owner preparer cannot self-approve)` → `Posting (balanced journal: Debit 6100 Gross Expense, Credit 1020 Net Bank, Credit 2100 Tax/Insurance Liability, Credit 1100 Advance/Loan Recovery)`.

## 6. Support & Versioned Document Center
`Support Ticket (auto SLA due date by priority)` → `In Progress / Resolved / Closed`.
`Document Registration (internal / restricted, expiry date, v1 history)` → `Access-controlled retrieval & version bump (restricted docs limited to owner/admin/accountant/creator)`.
