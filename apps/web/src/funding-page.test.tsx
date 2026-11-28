import {renderToStaticMarkup} from "react-dom/server";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {describe,it,expect} from "vitest";
import {canUseFunding,type FundingEntry} from "@novo/contracts/funding";
import {FundingManagementPage,FundingHistory,FundingSummary,PostingForm,ReversalForm,fundingError,fundingMoney} from "./funding-page";
import {ApiError,type Session} from "./api";
import {protectedQueryKey} from "./session-cache";
const session=(role:string):Session=>({user:{id:"synthetic",name:"Synthetic",email:"fake@example.test",tenantId:"tenant-a",role},tenant:{id:"tenant-a",name:"Synthetic",slug:"synthetic"},csrfToken:"synthetic"});
function renderPage(role:string){const client=new QueryClient({defaultOptions:{queries:{retry:false}}});const html=renderToStaticMarkup(<QueryClientProvider client={client}><FundingManagementPage session={session(role)}/></QueryClientProvider>);client.clear();return html;}
const entry:FundingEntry={id:"synthetic",direction:"DEBIT",amount:"100.25",kind:"REVERSAL",reference:"synthetic-ref",description:"<script>unsafe</script>",reversalOfId:"synthetic-original",occurredAt:"2026-11-19T17:00:00Z"};
describe("Funding frontend contracts",()=>{
it("renders native owner forms without pretending data was loaded",()=>{const html=renderPage("OWNER");expect(html).toContain("Buat kategori");expect(html).toContain("Buka rekening");expect(html).toContain("required");expect(html).toContain("Memuat Funding");expect(html).not.toContain("Saldo titipan</dt><dd>");});
it("finance officer retains posting without category policy creation",()=>{const html=renderPage("FINANCE_OFFICER");expect(html).toContain("Buka rekening");expect(html).not.toContain('aria-label="Buat kategori"');});
it("auditor sees no mutation forms",()=>{const html=renderPage("AUDITOR");expect(html).not.toContain("<form");expect(html).toContain("Funding — simpanan anggota");});
it.each(["CASHIER","VIEWER","CATERING_MANAGER"])("denies frontend access for %s",role=>{const html=renderPage(role);expect(html).toContain("tidak memiliki akses");expect(html).not.toContain("<form");});
it("aligns roles with backend permission contract",()=>{expect(canUseFunding("FINANCE_OFFICER","post")).toBe(true);expect(canUseFunding("FINANCE_OFFICER","configure")).toBe(false);expect(canUseFunding("TREASURER","configure")).toBe(true);expect(canUseFunding("CHAIRMAN","post")).toBe(false);});
it("renders posted reversal, WIB time and escaped text in semantic table",()=>{const html=renderToStaticMarkup(<FundingHistory entries={[entry]}/>);expect(html).toContain("<caption>");expect(html).toContain('scope="col"');expect(html).toContain("20 Nov");expect(html).toContain("REVERSAL / DEBIT");expect(html).toContain("synthetic-original");expect(html).not.toContain("<script>");expect(html).toContain("&lt;script&gt;");});
it("renders honest empty history",()=>expect(renderToStaticMarkup(<FundingHistory entries={[]}/>)).toContain("Belum ada mutasi"));
it("separates restricted and unclassified balances from revenue",()=>{const html=renderToStaticMarkup(<FundingSummary report={{accountCount:2,credits:"1000.00",debits:"50.00",balance:"950.00",restrictedBalance:"400.00",unclassifiedBalance:"50.00"}}/>);expect(html).toContain("bukan pendapatan koperasi");expect(html).toContain("Belum diklasifikasikan");expect(html).toContain("filter tanggal hanya");});
it("does not leak arbitrary internal error messages",()=>{expect(fundingError(new Error("private database credentials"))).not.toContain("credentials");expect(fundingError(new ApiError(409,"Saldo tidak cukup"))).toBe("Saldo tidak cukup");});
it("formats historical cents instead of rounding them away",()=>expect(fundingMoney("100.25")).toContain("100,25"));
it("formats aggregate amounts beyond Number precision exactly",()=>expect(fundingMoney("9999999999999999.99")).toBe("Rp\u00a09.999.999.999.999.999,99"));
it("renders native posting controls and preserves policy-disabled withdrawal",()=>{const html=renderToStaticMarkup(<PostingForm account={{id:"synthetic",accountNo:"SYN",categoryId:"category",member:{id:"member",memberNo:"SYN",name:"Synthetic"},category:{id:"category",code:"EVENT",name:"Event",active:true,restricted:true,allowWithdrawal:false,allowRefund:false},balance:"100.00"}} save={async()=>undefined}/>);expect(html).toContain('step="1"');expect(html).toContain('max="999999999999"');expect(html).toContain('value="WITHDRAWAL" disabled');expect(html).toContain('value="REFUND" disabled');expect(html).toContain("Referensi unik");expect(html).toContain('minLength="6"');});
it("requires explicit correction reason and confirmation, never delete",()=>{const html=renderToStaticMarkup(<ReversalForm accountId="synthetic" entry={entry} save={async()=>undefined}/>);expect(html).toContain('type="checkbox" required');expect(html).toContain("bukan persetujuan refund");expect(html).toContain("Entri asli dipertahankan");});
it("scopes query cache by principal role",()=>expect(protectedQueryKey("funding",session("OWNER"),"/accounts")).not.toEqual(protectedQueryKey("funding",session("AUDITOR"),"/accounts")));
});
