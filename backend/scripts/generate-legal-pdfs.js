// One-off generator for the two customer-facing legal PDFs linked from the
// site footer (Layout.jsx) — Terms & Conditions and Transit Warranty.
// Run with: node scripts/generate-legal-pdfs.js
//
// These replace frontend/public/terms-and-conditions.pdf (which was, until
// now, an unrelated Australian freight-forwarder's boilerplate — "COMONN
// Pty Ltd (ACN 687 152 610)", Australian Consumer Law, AUD amounts — never
// actually adapted for the real Indian entity) and add a real
// transit-warranty.pdf (the footer's "Transit Warranty" link was previously
// a dead `href="#"`).
//
// Facts baked in here (verified against the live codebase, not invented):
//  - Legal entity: COMONN Private Limited, GSTIN 36AANCC9144M2ZZ, Hyderabad,
//    Telangana (as given by the site owner — CIN/full street address not
//    available anywhere in the repo, so intentionally omitted rather than
//    fabricated).
//  - Warranty tiers (backend/src/services/addonCatalog.js, WarrantyTier
//    table) are admin-editable, so this document describes the MECHANISM
//    (bracket shown at booking) rather than hardcoding rupee figures that
//    could go stale the next time an admin edits a tier.
//  - Dangerous-goods list matches Payment.jsx's DG_ITEMS exactly.
//  - Destination countries match Home.jsx's COUNTRIES (minus India, the
//    origin-only option) — 22 countries, matching the site's own FAQ copy.
//  - Price-beat guarantee wording matches Home.jsx's modal copy.
//  - Cancellation behaviour matches order.controller.js's actual
//    cancelOrder logic (free pre-pickup cancellation, automatic wallet
//    refund, manual gateway refund) — not invented policy.
//  - The AU original's 12-month "legal proceedings extinguished" clause and
//    its Personal Property Securities Act lien-registration mechanism have
//    no Indian equivalent and were reworked (see Clause 6(h) and Clause 14
//    below) rather than translated word-for-word.

const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const { LOGO_PATH, LOGO_ICON_PATH } = require('../src/utils/pdfHelpers');

const NAVY = '#0E1B3D';
const CORAL = '#FF5A36';
const SECTION_BG = '#EAF0FF';
const SLATE = '#3A4256';
const OUT_DIR = path.join(__dirname, '../../frontend/public');

const COUNTRIES_SERVED = 'Australia, Austria, Canada, France, Germany, Ireland, Italy, Kuwait, Malaysia, the Netherlands, New Zealand, Poland, Portugal, Saudi Arabia, Singapore, South Africa, Spain, Sweden, Switzerland, the United Arab Emirates, the United Kingdom and the United States of America';

const DG_ITEMS = 'spare batteries, flammable liquids, gases, corrosives, oxygen, explosives, infectious substances, oxidizing materials, toxic substances, organic peroxides, flammable solids, magnetized materials, and radioactive materials';

function drawHeader(doc, { withTitleBar, title } = {}) {
  const top = 36;
  if (fs.existsSync(LOGO_PATH)) {
    doc.image(LOGO_PATH, 545 - 100, top, { width: 100 });
  } else {
    doc.font('Helvetica-Bold').fontSize(14).fillColor(NAVY).text('COMONN', 50, top, { align: 'right', width: 495 });
  }
  doc.y = top + 34;
  if (withTitleBar) {
    const barTop = doc.y;
    doc.rect(50, barTop, 495, 34).fill(NAVY);
    doc.fillColor('#fff').font('Helvetica-Bold').fontSize(15).text(title, 60, barTop + 10, { width: 475 });
    doc.y = barTop + 34 + 16;
  }
  doc.fillColor(SLATE);
}

function drawWatermark(doc) {
  if (!fs.existsSync(LOGO_ICON_PATH)) return;
  const size = 300;
  doc.opacity(0.05).image(LOGO_ICON_PATH, (doc.page.width - size) / 2, (doc.page.height - size) / 2, { width: size });
  doc.opacity(1);
}

function sectionHeader(doc, text) {
  doc.moveDown(0.9);
  // Avoid a section bar landing right at the bottom of a page with its
  // body text pushed entirely onto the next (looks like an orphaned,
  // near-blank page) — force the break ourselves before drawing the bar.
  if (doc.y > doc.page.height - doc.page.margins.bottom - 120) {
    doc.addPage();
  }
  const y = doc.y;
  doc.rect(50, y, 495, 24).fill(SECTION_BG);
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(12).text(text, 60, y + 6, { width: 475 });
  doc.y = y + 24 + 10;
  doc.fillColor(SLATE).font('Helvetica').fontSize(9.5);
}

function para(doc, text, opts = {}) {
  doc.font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5).fillColor(SLATE).text(text, 50, doc.y, { width: 495, align: 'justify', ...opts });
  doc.moveDown(0.55);
}

function buildDoc(filename, title, renderBody) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, bufferPages: true });
    const filePath = path.join(OUT_DIR, filename);
    const stream = fs.createWriteStream(filePath);
    doc.pipe(stream);

    let first = true;
    doc.on('pageAdded', () => {
      drawWatermark(doc);
      drawHeader(doc, first ? { withTitleBar: true, title } : {});
      first = false;
    });
    // Manually fire the first page's header (pageAdded doesn't fire for the
    // document's initial page, only subsequent ones).
    drawWatermark(doc);
    drawHeader(doc, { withTitleBar: true, title });

    renderBody(doc);

    stream.on('finish', resolve);
    stream.on('error', reject);
    doc.end();
  });
}

async function generateTerms() {
  await buildDoc('terms-and-conditions.pdf', 'COMONN TERMS & CONDITIONS', (doc) => {
    para(doc, "By instructing COMONN Private Limited (\"the Company\", \"Comonn\", \"we\", \"us\" or \"our\") to supply the Services, the Customer agrees to accept and be bound by the Company's trading terms and conditions set out below. All business undertaken by the Company is subject to these terms and conditions, which operate alongside, and do not replace, any additional policy or page published on www.comonn.in from time to time (including the Transit Warranty terms, where applicable).");

    sectionHeader(doc, '1. Definitions');
    para(doc, '"Company" shall mean COMONN Private Limited, a company incorporated in India (GSTIN 36AANCC9144M2ZZ), with its registered office in Hyderabad, Telangana, India, and includes its employees, servants, agents, subsidiaries, associated entities, successors and/or assigns.');
    para(doc, '"Customer" shall mean the shipper (consignor), the receiver (consignee), the owner of the Goods, or the person for whom any of the Services are arranged and/or performed.');
    para(doc, '"Goods" shall mean the parcels, cartons, boxes, pallets, chattels, articles or things tendered by the Customer for the Services, and shall include any packaging or container(s) delivered with the same to the Company or a Subcontractor by the Customer or on its behalf.');
    para(doc, '"Government Authority" means, without limitation, any Indian or foreign government department, authority, agency or body with responsibility for the import or export of goods, customs clearance, or the collection of revenue on the import or export of goods, including without limitation the Central Board of Indirect Taxes and Customs ("CBIC"), the Directorate General of Foreign Trade ("DGFT"), the Reserve Bank of India ("RBI"), and the corresponding customs or revenue authority of the destination country.');
    para(doc, '"Services" shall mean the collection, carriage, transport, movement, packing, handling, storage/warehousing, customs clearance facilitation, and/or any other service arranged or performed by the Company pursuant to, or ancillary to, this contract with the Customer, and includes the Comonn Storage box-rental service where the Customer has booked it.');
    para(doc, '"Dangerous Goods" shall mean such of the Goods as are, or become, in fact or at law, noxious, dangerous, hazardous, explosive, radioactive, inflammable, or capable by their nature of causing damage or injury to other goods, persons, animals or property, including without limitation the categories listed at Clause 15 (Valuables, Dangerous and Restricted Goods) below.');
    para(doc, '"Valuables" shall mean bullion, coins, precious stones, jewellery, antiques, or works of art. "Perishable Goods" shall mean such of the Goods as are liable to deteriorate in quality and/or value, including but not limited to food, beverages, and plants.');
    para(doc, '"Subcontractor" shall mean any person, firm or company (other than the Company) engaged to arrange or perform the Services or any part of them, including without limitation airlines, customs brokers, and last-mile delivery partners in the destination country.');
    para(doc, '"Carriage by Air Convention" means the Warsaw Convention (1929), the Hague Protocol (1955), and the Montreal Convention (1999), as applicable and as given effect in India by the Carriage by Air Act, 1972, together with any corresponding carriage-by-sea legislation (including the Carriage of Goods by Sea Act, 1925) where the Services involve sea freight.');
    para(doc, '"Applicable Consumer Law" means the Consumer Protection Act, 2019, the Consumer Protection (E-Commerce) Rules, 2020, and any rules made thereunder.');
    para(doc, '"GST" means the Goods and Services Tax leviable under the Central Goods and Services Tax Act, 2017, the Integrated Goods and Services Tax Act, 2017, and the corresponding State Goods and Services Tax enactments.');
    para(doc, 'Words importing the singular include the plural and vice versa, words importing any gender include all genders, and words importing a person include a firm, company or other entity, where appropriate.');

    sectionHeader(doc, '2. Not a Common Carrier / Entire Agreement');
    para(doc, 'The Company is not a common carrier and accepts no liability as such. The Services are arranged, undertaken and/or performed by the Company subject only to these terms and conditions, which constitute the entire agreement between the Company and the Customer. No person has the authority to waive or vary these terms on the Company\'s behalf. The Company reserves the right, at its sole discretion, to refuse to arrange, undertake or perform any of the Services for any Customer, whether before, during or after a Service has commenced, and further reserves the right to open and/or inspect any Goods at its discretion and at the Customer\'s expense, including where required to do so by any Government Authority.');

    sectionHeader(doc, '3. Contracts with Third Parties');
    para(doc, 'The Customer authorises the Company to contract, either in its own name or in the name of the Customer, with any Subcontractor for the performance of any Service agreed to be arranged or performed under this contract, and authorises any Subcontractor to further subcontract. Any such contract may be made on any terms used by that Subcontractor, including terms that limit or exclude liability. The Company shall be entitled to the benefit of all rights, defences and immunities available to any Subcontractor in respect of the Services provided. A Subcontractor\'s terms are available from the Company on request.');

    sectionHeader(doc, '4. Prevention of Suit / Himalaya Clause');
    para(doc, 'The Customer undertakes that no claim or allegation shall be made against the Company\'s employees, servants, agents, or Subcontractors (including their employees and agents) which imposes or attempts to impose upon any such party any liability whatsoever in connection with the Goods, whether or not arising out of negligence. If any such claim is nevertheless made, the Customer will indemnify the Company against all consequences thereof. Every such party shall have the benefit of all provisions in this contract benefiting the Company, and in entering this contract the Company does so not only on its own behalf but also as agent and trustee for such parties.');

    sectionHeader(doc, '5. Warranties by the Customer');
    para(doc, 'The Customer warrants that: (a) it is the owner of the Goods, or otherwise has the authority of the owner, to consign the Goods on and subject to these terms; (b) the person delivering the Goods to the Company is authorised to accept these terms on the Customer\'s behalf; (c) the packing, marking, and description of the Goods, and all values and other particulars furnished to the Company, are adequate and accurate for carriage, customs and any other purpose, and the Customer indemnifies the Company against all loss, expense, fines or damage arising from any inadequacy, inaccuracy or omission; and (d) performance of the Services to effect the Customer\'s instructions will not breach any law, including any export-control, foreign-exchange or customs law applicable in India or the destination country.');

    sectionHeader(doc, '6. Exclusion and Limitation of Liability');
    para(doc, 'Subject to this Clause and any mandatory applicable statute or law, the Company shall not be liable for any loss or damage suffered by the Customer or any other person, however caused or arising, whether: (i) arising from an authorised or unauthorised act, or a contemplated or uncontemplated act, under this contract; (ii) caused by the negligence of the Company\'s servants, employees, agents and/or Subcontractors; (iii) caused by a breach or fundamental breach of contract; (iv) resulting from any quotation, statement or information given on behalf of the Company as to the classification of, or liability for, customs duty, GST or other impost applicable to the Goods; (v) occasioned by the Company complying with any requirement or directive of a Government Authority in relation to the Goods; (vi) occasioned by examination or treatment of the Goods by a Government Authority.');
    para(doc, '(b) In all cases where liability cannot be excluded because of mandatory applicable law, the liability of the Company is limited to the lesser of Rs. 10,000 (the value of the complimentary Transit Warranty cover included with every shipment) or the Declared Value of the Goods, unless the Customer has purchased additional Transit Warranty cover at checkout, in which case the Company\'s liability is limited to the Warranty Limit shown in the Warranty Confirmation, all as further set out in the Transit Warranty terms published at www.comonn.in.');
    para(doc, '(c) Where any mandatory applicable statute, convention or law compulsorily applies to the Company and/or a Subcontractor (including a Carriage by Air Convention or the Carriage of Goods by Sea Act, 1925, as amended), the provisions of that statute, convention or law are deemed incorporated herein and any rights, immunities and/or defences available under it shall be available to the Company.');
    para(doc, '(d) Without limiting the foregoing, neither party shall in any circumstances be liable for indirect or consequential loss or damage, including loss of market, loss of profit or loss of contracts, howsoever caused.');
    para(doc, '(e) No declaration of value will be made for the purpose of extending liability, and the Goods will be carried at the Customer\'s risk, unless express written instructions to declare a higher value are given by the Customer and accepted in writing by the Company (which may include purchasing additional Transit Warranty cover at checkout) and any applicable extra charge is paid.');
    para(doc, '(f) Claim notification periods: (i) any claim for loss or damage must be notified in writing to the Company within 7 business days of delivery of the Goods, or the date the Services are completed, whichever occurs first; (ii) any claim for loss or non-delivery must be notified in writing within 7 business days from the date the Goods should have been delivered. Timely notification under this Clause is a condition precedent to the Company\'s consideration of a claim. Nothing in this Clause is intended to, nor shall it, reduce the period within which the Customer may institute legal proceedings below that prescribed under the Limitation Act, 1963, or otherwise limit any right the Customer has under Applicable Consumer Law.');

    sectionHeader(doc, '7. Extension of Liability / Transit Warranty');
    para(doc, 'Every shipment booked with the Company includes complimentary Transit Warranty cover up to Rs. 10,000, on the terms set out in the Company\'s Transit Warranty terms and conditions (available at www.comonn.in/transit-warranty.pdf), which are supplementary to, and form part of, this contract. The Customer may, at the time of booking, choose to purchase a higher level of Transit Warranty cover (up to the maximum bracket then offered on the Company\'s website) for an additional charge shown at checkout before payment is made. Where the Customer does not purchase additional cover, the Company\'s liability for the Goods is limited as set out in Clause 6(b) above. The Customer may also wish to consider its own independent insurance cover for any loss or damage not fully covered under the Transit Warranty.');

    sectionHeader(doc, '8. Loading and Unloading');
    para(doc, 'The Customer shall be responsible for making the Goods available for collection, and for the adequacy of packing and suitability of the Goods for the Services booked. The Company or its Subcontractor shall exercise reasonable care while loading and unloading the Goods. The Goods may, at any time, be stored or otherwise held at any place, or moved between places, at the sole discretion of the Company, whether storage is incidental to or the primary Service provided, at the Customer\'s risk and expense (including any incidental storage charges shown at the time of booking or subsequently notified by the Company).');

    sectionHeader(doc, "9. Customer's Indemnity");
    para(doc, 'The Customer shall indemnify the Company in respect of any claim, loss, damage, payment, fine, expense, duty, tax, impost, outlay, cost or other liability reasonably incurred by the Company (a) arising directly or indirectly from any Service arranged or performed by the Company, or (b) as a result of any breach of the terms, conditions or warranties in this contract by the Customer, or (c) arising from any inherent defect, quality or vice of the Goods.');

    sectionHeader(doc, '10. Quotations and Pricing');
    para(doc, 'Quotations for the Services, whether displayed on the Company\'s website, provided to the Customer directly, or emailed to the Customer, are estimates based on the information (including weight and dimensions) provided by the Customer at the time, and are subject to revision without notice at the Company\'s discretion prior to booking. The Company reserves the right to re-weigh and/or re-measure the Goods to determine the correct chargeable weight. If the correct chargeable weight is greater than that originally charged, the Customer will be liable for, and will be charged, the difference.');

    sectionHeader(doc, '11. Authority for Payment of Expenses/Duties/Inspection/Release of Goods');
    para(doc, 'The Customer authorises the Company, in effecting the Services but with no obligation on the Company\'s part, to (a) pay any duties, taxes, imposts, outlays, costs or charges in respect of the Goods and/or Services, and (b) allow inspection and/or release of the Goods, or any information or documents relating thereto, as required by a Government Authority. The Customer shall indemnify the Company in respect of any disbursement, expense, cost, loss, fine or damage reasonably incurred by the Company in connection with the above and releases the Company from any liability in connection therewith. Customs duties, import taxes and similar charges levied by the destination country, where applicable, are the responsibility of the consignee/receiver and are ordinarily collected on delivery, not at the time of booking.');

    sectionHeader(doc, '12. Responsibility for Fees/Charges');
    para(doc, 'The Customer shall pay the Company all fees and charges shown at the time of booking, together with any additional charges reasonably incurred by the Company in respect of the Services performed, including but not limited to: (a) redelivery charges where an attempted delivery fails due to the receiver being unavailable; (b) futile-collection charges where a scheduled pickup cannot proceed because the Goods are unavailable, unpackaged or unlabelled; (c) additional handling or recalculated freight charges where the Goods are found, on reweighing or remeasuring, to differ from what was declared at booking (see Clause 10); and (d) any storage charges applicable under Clause 8 above. All such charges, where applicable, will be shown to the Customer in writing (including by email) before being applied, save where they arise from circumstances outside the Company\'s control (such as a failed delivery attempt) in which case they will be notified as soon as reasonably practicable. All fees and charges are payable immediately upon the Company\'s invoice and are non-refundable save as set out in Clause 19 (Cancellation, Refunds and Returns) below.');

    sectionHeader(doc, '13. Routes, Procedures and Method');
    para(doc, 'If the Customer requests a particular method, route or type of Service, the Company shall give due consideration to that request but shall at all times retain the right to choose or vary the method, route, type of Service or procedure adopted in respect of the Services performed, acting reasonably.');

    sectionHeader(doc, '14. Lien over Goods');
    para(doc, 'The Company, as a bailee of the Goods, shall be entitled to exercise a general lien over the Goods and any related documents for all sums payable by the Customer to the Company, in accordance with Sections 170 and 171 of the Indian Contract Act, 1872. If any sum remains unpaid for more than 30 days after it becomes due, the Company may, after giving the Customer 7 days\' prior written notice of its intention to do so, sell the Goods (or a sufficient portion of them) in such manner as it considers reasonable and apply the proceeds towards the sums owed, remitting any balance to the Customer. This Clause does not affect any other right or remedy available to the Company at law.');

    sectionHeader(doc, '15. Valuables, Dangerous and Restricted Goods');
    para(doc, 'Except as separately agreed in writing, the Company does not accept Valuables or Dangerous Goods for carriage. Dangerous Goods for the purpose of this Clause include, without limitation: ' + DG_ITEMS + '. The Customer acknowledges that lithium-ion batteries cannot be carried via air freight through the Company\'s network, and that any fluids must be drained from machine parts prior to shipment. Should the Customer nevertheless tender any such Goods, or cause the Company or a Subcontractor to handle or deal with such Goods otherwise than as agreed in writing, the Customer (and not the Company) shall be liable for any loss, damage or cost arising, and shall indemnify the Company against all penalties, duties, claims and expenses arising in connection therewith; any such Goods may be destroyed or otherwise dealt with at the sole discretion of the Company or any Government Authority, without liability to the Company.');
    para(doc, 'The Customer undertakes that any such Goods are packed and marked having regard to their nature, and in compliance with all applicable laws and regulations, and indemnifies the Company against all claims, losses or expenses arising from a breach of this undertaking.');

    sectionHeader(doc, '16. Delivery / Completion');
    para(doc, 'The Company is authorised to deliver the Goods to the consignee (or its agent) at the address nominated by the Customer, consignor or consignee, and the Company shall be deemed to have delivered the Goods if it or the relevant Subcontractor obtains a signed delivery confirmation, a recorded proof of delivery, or a contemporaneous record verifying the identity of any person accepting delivery at that address. If delivery cannot be effected because the nominated address is unattended or delivery is otherwise not possible, the Company may, at its option, leave the Goods at the nominated place (where safe to do so), hold the Goods for redelivery or collection, or return the Goods to the Customer, in each case at the Customer\'s risk and expense. Dates and times specified or requested for delivery or completion of any Service are estimates only, and the Company shall not be liable for failure to complete the Services by any such date or time, save as required by Applicable Consumer Law.');

    sectionHeader(doc, '17. Sale and Disposal of Goods');
    para(doc, 'The Company and its Subcontractors shall be entitled, at the cost and expense of the Customer and subject to compliance with applicable law, to sell or dispose of: (a) Goods which, in the Company\'s opinion, cannot be delivered by reason of being insufficiently or incorrectly addressed, or because the consignee has not accepted or collected them, after the Company has made reasonable attempts to contact the Customer; (b) Perishable Goods which appear to be deteriorating, if the Customer fails to adequately instruct the Company or fails to pay the costs necessary to implement the Customer\'s instructions; and (c) Goods reasonably considered abandoned. Any surplus proceeds of sale, after deducting the Company\'s fees, charges and costs of sale, shall be remitted to the Customer.');

    sectionHeader(doc, '18. Regulation Compliance');
    para(doc, 'The Customer shall exercise all reasonable care and comply with all applicable laws, regulations, directions and industry standards relating to the packing, carriage, storage, customs clearance, export control and delivery of the Goods, including without limitation the Customs Act, 1962, the Foreign Trade (Development and Regulation) Act, 1992, and the Foreign Exchange Management Act, 1999, and shall provide such information and documents as may be necessary for the Company to exercise such care and comply with such laws. The Company shall not be liable to the Customer or any other party for loss or expense due to the Customer\'s failure to comply with this Clause, and the Customer will indemnify the Company for any expense, damage or liability incurred by the Company as a result.');

    sectionHeader(doc, '19. Cancellation, Refunds and Returns');
    para(doc, 'The Customer may cancel a booking free of charge, and receive a full refund of amounts paid, at any time before the Goods are collected by the Company or its Subcontractor. Once the Goods have been collected, the booking cannot be cancelled through the Company\'s website, and the Customer should contact the Company\'s support team (support@comonn.in / +91 9108038783) to discuss the available options, which may include redirection, return to sender (at the Customer\'s cost), or, in the Company\'s discretion, a partial refund having regard to the stage reached and any costs already incurred by the Company. Where a valid cancellation is made before collection: (a) any portion of the price paid using Comonn wallet balance is credited back to the Customer\'s wallet immediately; and (b) any portion paid by card, UPI or net banking through the Company\'s payment gateway is refunded to the original payment method, ordinarily within 5–7 business days of the refund being processed, in line with the applicable payment gateway\'s and the Reserve Bank of India\'s prevailing timelines. As the Services are for the carriage of Goods and not for the sale of goods, no "return" of a completed shipment is possible once delivered; any complaint about the condition of delivered Goods should instead be raised as a Transit Warranty claim under Clause 7 above, within the time limits set out in the Transit Warranty terms.');

    sectionHeader(doc, '20. Price-Beat Guarantee');
    para(doc, 'Where a Customer identifies a genuinely cheaper, like-for-like quote from another courier for the same origin, destination, weight bracket and service level (Economy or Express), and shares that competing quote with the Company before booking, the Company will, at its discretion, beat that quote by 5%. The comparison must be apples-to-apples: a quote for a different service tier, a promotional first-booking discount, or a quote that is no longer available, will not qualify. This guarantee is offered as a goodwill commercial practice and does not form part of the price payable under any booking unless expressly confirmed in writing by the Company before that booking is made.');

    sectionHeader(doc, '21. Law and Jurisdiction');
    para(doc, 'This contract, and any dispute or claim arising out of or in connection with it (including non-contractual disputes or claims), shall be governed by the laws of India. Subject to the Customer\'s rights under Applicable Consumer Law to approach a Consumer Commission having jurisdiction over the Customer\'s own place of residence or business, the courts at Hyderabad, Telangana shall have exclusive jurisdiction to settle any dispute arising out of or in connection with this contract.');

    sectionHeader(doc, '22. Representations');
    para(doc, 'Where the Company has notified the Customer, or the Customer\'s agent, of these terms and the Customer instructs the Company to supply the Services, or otherwise accepts these terms (including by booking through the Company\'s website or app), the Customer agrees that it did not rely on any representation, promise, warranty or condition of the Company not expressly made in writing as part of this contract.');

    sectionHeader(doc, '23. Severance and Waiver');
    para(doc, 'If any provision, or part of any provision, of this contract is found to be unenforceable, that shall not affect the application of any other part of that provision or any other provision of this contract. Should the Company elect not to exercise any of its rights under this contract, that shall not constitute a waiver of its rights in relation to any other or subsequent breach by the Customer.');

    sectionHeader(doc, '24. Inconsistency and Priority');
    para(doc, 'To the extent of any inconsistency between enforceable terms, these terms shall prevail over any other terms issued by the Customer, including the Customer\'s own standard purchase order or booking form, which is no derogation from these terms and conditions.');

    sectionHeader(doc, '25. Consumer Protection');
    para(doc, 'Nothing in these terms and conditions is intended to limit or exclude any right the Customer has as a "consumer" under the Consumer Protection Act, 2019, or the Consumer Protection (E-Commerce) Rules, 2020, and to the extent any term is rendered void or inapplicable by that legislation, it shall be read down only to the extent required to give effect to that legislation, and no further. Where the Customer is availing the Services for the purposes of a business, trade, profession or occupation (and not predominantly for personal use), the Customer acknowledges that certain protections under that Act that are specific to personal, non-commercial use may not apply.');
    para(doc, 'Grievance Officer: in accordance with the Consumer Protection (E-Commerce) Rules, 2020, and the Information Technology Act, 2000, complaints or grievances relating to the Services may be addressed in writing to the Company\'s Grievance Officer at support@comonn.in. The Company will acknowledge a grievance within 48 hours of receipt and endeavour to resolve it within one month from the date of receipt.');

    sectionHeader(doc, '26. Force Majeure');
    para(doc, 'Where the Company is unable to carry out any obligation under this contract, or any loss or damage is caused to the Goods, by reason of any circumstance beyond its reasonable control (including but not limited to natural disaster, strikes, war, civil unrest, acts of any government or Government Authority, pandemic-related restrictions, or failure of a Subcontractor or carrier for a reason beyond the Company\'s control), the Company shall be excused and released from such obligation or liability to the extent of such prevention, restriction or interference.');

    sectionHeader(doc, '27. Privacy');
    para(doc, 'The Company collects and processes personal data (including name, contact details, address, and transaction information) in order to provide the Services, in accordance with the Information Technology Act, 2000 (and rules made thereunder) and the Digital Personal Data Protection Act, 2023. This personal data is used to process bookings, arrange carriage and customs clearance, communicate with the Customer about an order, issue invoices, and, where the Customer has not opted out, to send offers the Company believes may be of interest. The Company does not sell or rent the Customer\'s personal data. It may be shared with Subcontractors (airlines, customs brokers, last-mile delivery partners), payment processors, auditors, and Government Authorities, strictly as necessary to provide the Services or where required by law — including, by the nature of international carriage, with recipients located outside India. Sensitive payment information (such as full card numbers) is never stored by the Company; payments are processed directly by the Company\'s payment gateway partner. The Customer may request access to, correction of, or erasure of their personal data, or raise a grievance about its handling, by writing to support@comonn.in, which the Company will treat as a request under the Digital Personal Data Protection Act, 2023, and respond to within the timelines prescribed by that Act.');

    sectionHeader(doc, '28. Amendments');
    para(doc, 'These terms and conditions, and the Transit Warranty terms, may be updated by the Company from time to time by publishing a revised version at www.comonn.in. The version in force at the time a booking is made shall govern that booking.');

    doc.moveDown(1);
    para(doc, 'This document was last updated and published by the Company; the current version in force is always the one published at www.comonn.in/terms-and-conditions.pdf.', { bold: false });
  });
}

async function generateWarranty() {
  await buildDoc('transit-warranty.pdf', 'COMONN TRANSIT WARRANTY', (doc) => {
    para(doc, 'By choosing Transit Warranty cover offered by COMONN Private Limited ("the Company") in respect of loss or damage to Goods, the Customer agrees to these Transit Warranty terms and conditions ("WTCs"), which are supplementary to, and incorporate, the Company\'s Terms & Conditions ("T&Cs", available at www.comonn.in/terms-and-conditions.pdf). To the extent of any inconsistency between these WTCs and the T&Cs, these WTCs shall prevail in respect of Transit Warranty claims.');

    sectionHeader(doc, '1. Warranty not Insurance');
    para(doc, 'The parties agree that these WTCs are not provisions amounting to a contract of insurance, but contractual provisions under which the Company agrees to compensate the Customer for Loss or Damage to the Goods, even in circumstances where the Company would otherwise have less or no liability to the Customer at law or under the T&Cs. The Company does not charge any claim excess or deductible in respect of a Warranty claim.');

    sectionHeader(doc, '2. Definitions');
    para(doc, '"Declared Value" means the value of the Goods declared by the Customer when choosing Transit Warranty cover during the booking process, as shown in the booking receipt.');
    para(doc, '"Depreciation" means the reduction in value of an item over time, calculated at 20% per annum from the date of its original purchase.');
    para(doc, '"Warranty Limit" means the level of Transit Warranty cover selected and paid for (if any) by the Customer during booking, up to the Declared Value of the Goods — every shipment includes complimentary cover up to Rs. 10,000 at no extra charge, with higher brackets available for an additional fee shown at checkout, as published from time to time at www.comonn.in.');
    para(doc, '"Loss or Damage" means actual physical loss of, or physical damage to, the Customer\'s Goods, and does not include any other loss of any kind, including indirect or consequential loss.');
    para(doc, '"Warranty" means the warranty the Company agrees to provide in respect of Loss or Damage to the Goods, subject to and pursuant to these WTCs.');
    para(doc, '"Warranty Confirmation" means the written confirmation of the Warranty Limit and other particulars relevant to the Warranty, as recorded in the Customer\'s booking receipt.');
    para(doc, '"Warranty Payment" means the fee (if any) charged for the Warranty Limit selected by the Customer, shown to the Customer and accepted by payment before the booking is confirmed.');

    sectionHeader(doc, '3. The Warranty');
    para(doc, 'In consideration of the Warranty Payment (if any) and subject to these WTCs, the Company warrants to pay the Customer for Loss or Damage that occurs during the performance of the Services by the Company, its employees or Subcontractors.');

    sectionHeader(doc, '4. The Warranty Cover');
    para(doc, 'If the Customer submits a claim for Loss or Damage to Goods subject to these WTCs, the Company agrees to pay the lesser of: (a) the reasonable cost of repair to the Goods; or (b) the cost of replacement of like goods in the market, not exceeding the original price the Customer paid for the Goods, less any reasonable salvage value, up to the Warranty Limit. If there is no market for like goods, the cost of replacement under (b) shall be the original purchase price less Depreciation since the date of original purchase, as best can be determined. If the Customer fails to reasonably salvage damaged Goods, the Company may deduct a value reasonably reflecting the market value of the Goods following damage. Where the Company settles a claim in full up to the Warranty Limit, this is done directly against the Customer\'s original invoice and booking receipt, without requiring a separate standalone insurance claim form.');

    sectionHeader(doc, '5. Warranty Cover Exclusions — Goods');
    para(doc, 'The following Goods are excluded from Warranty cover: (a) perishable goods, including food, beverages, and other temperature-controlled goods; (b) live goods, including plants, animals, fish, reptiles or birds; (c) money, bullion, cheques, securities, shares, bonds, bills of exchange, or any negotiable instrument or document representing money, property or title; (d) loose precious or semi-precious stones; (e) human remains or ashes; (f) Dangerous Goods as defined in the T&Cs, including ' + DG_ITEMS + '; (g) alcoholic beverages; (h) cigarettes, e-cigarettes or tobacco products; (i) glass objects and items containing glass; (j) china, crockery, marble, ceramic, porcelain, or similar fragile stone/imitation-stone products; (k) framed items containing glass or mirrors where the internal or external packaging does not meet the Company\'s or carrier\'s packaging guidelines; (l) furs and ivory; (m) jewellery, watches, and precious metals; (n) batteries, other than batteries inside mobile phones, laptops or tablets; (o) narcotics and psychotropic substances; (p) goods that are illegal to import into the destination country; (q) used personal effects or items of sentimental value (such as family photo albums); (r) motor vehicles of any kind; (s) watercraft, jet skis or similar vessels; (t) items with existing damage or in poor condition at the time of booking; (u) furniture, antiques, picture frames, prints, paintings or other works of art; and (v) household goods removals (bulk household relocations).');

    sectionHeader(doc, '6. Warranty Cover Exclusions — Risks and Causes');
    para(doc, 'Loss or Damage arising from the following is excluded from Warranty cover: (a) rust, oxidisation or discolouration; (b) rejection, detention, condemnation or confiscation of the Goods by any government, Government Authority, or public/local authority; (c) dismantling, assembly, testing or fabrication of the Goods other than as required in the ordinary course of the Services; (d) ordinary wear and tear; (e) faulty manufacture or an inherent defect in the Goods; (f) war, strikes, action of a government or customs authority (including refusal of import permission), or nuclear/radioactive contamination; (g) mould; (h) insufficient, deficient or unsuitable packing, particularly where not packed to at least the standard recommended by the original manufacturer for the mode of transit used; (i) mechanical or electrical breakdown or malfunction where no external evidence of damage can be shown; (j) loss of data; and (k) destruction of the Goods by a foreign government or customs authority due to non-compliance with that country\'s laws or regulations, or delay in collection.');

    sectionHeader(doc, '7. Geographic Exclusions');
    para(doc, 'Transit Warranty cover under these WTCs is available only in respect of shipments to the destination countries serviced by the Company from time to time (currently ' + COUNTRIES_SERVED + ' — see www.comonn.in for the Company\'s current list of destinations). Cover is further excluded in respect of any shipment to, from, or routed through any country that is, at the relevant time, subject to a comprehensive trade or economic sanctions regime of the Government of India, the United Nations Security Council, the United States, the United Kingdom or the European Union, or where providing such cover would otherwise contravene the Foreign Trade (Development and Regulation) Act, 1992, or the Foreign Exchange Management Act, 1999.');

    sectionHeader(doc, '8. Claims Processing');
    para(doc, 'Any claim for damage to Goods must be lodged in writing to the Company within 7 business days of delivery of the Goods, or the date the Services are completed, whichever occurs first. Any claim for loss or non-delivery of Goods must be notified in writing within 7 business days from the date the Goods should have been delivered, or the Services should have been completed, whichever occurs first. Timely notification is a condition precedent to the Company\'s consideration of the claim; nothing in this Clause reduces the Customer\'s rights under the Limitation Act, 1963, or Applicable Consumer Law to bring legal proceedings within the period otherwise available to it by law.');
    para(doc, 'In respect of all Warranty claims, the Customer must, in addition to completing the Company\'s claim form, supply all supporting documentation and evidence reasonably required to assess the claim (such as photographs of the damage and the original packaging, and proof of value). The Customer agrees that it will: (a) take all reasonable measures to avoid or minimise further loss, damage or expense; (b) note the relevant details of the loss or damage on the delivery record and provide these to the Company; (c) preserve any damaged or defective item as evidence for the Company\'s assessment; (d) not authorise repair or replacement of the lost or damaged Goods without the Company\'s prior written consent; and (e) not make any settlement, admission of liability, or promise of payment to a third party without the Company\'s written consent. The Company may reduce the amount paid under the Warranty to the extent it is prejudiced by the Customer\'s failure to comply with this Clause. Only the Customer may claim under the Warranty, and a claim will not be accepted unless made in accordance with this Clause.');
    para(doc, 'If the Customer is a GST-registered business making a Warranty claim and provides its valid GSTIN, the Company will settle the claim exclusive of GST, on the basis that the Customer may be entitled to claim input tax credit under the Central Goods and Services Tax Act, 2017. If the Customer is an individual, or is not GST-registered, the Company will settle the claim inclusive of applicable GST.');

    sectionHeader(doc, '9. Relationship to the Terms & Conditions');
    para(doc, 'Words and terms used in these WTCs have the same meaning as in the T&Cs, unless the context requires otherwise. The Customer acknowledges that it has read, and agrees to, the T&Cs, which are deemed incorporated into these WTCs.');
  });
}

(async () => {
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
  await generateTerms();
  await generateWarranty();
  console.log('Generated:', path.join(OUT_DIR, 'terms-and-conditions.pdf'));
  console.log('Generated:', path.join(OUT_DIR, 'transit-warranty.pdf'));
})();
