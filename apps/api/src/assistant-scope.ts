import type {Request,Response,NextFunction} from "express";
import {z} from "zod";

export const assistantQuestion=z.object({question:z.string().trim().min(3).max(2000)});
export const assistantScopeVersion="cooperative-scope-v1";
export const assistantRefusal={
 answer:"Maaf, saya hanya membantu pertanyaan operasional NOVO dan layanan koperasi: Store, Shuttle, Catering, simpanan, pembiayaan, keanggotaan, serta prosedur dan laporan terkait. Silakan ajukan pertanyaan dalam konteks tersebut. Saya tidak dapat menjalankan transaksi atau menampilkan data pribadi melalui percakapan.",
 sources:[] as string[],intent:"OUT_OF_SCOPE",retrievalMode:"scope_refusal",scopeVersion:assistantScopeVersion,
};

// Conservative deterministic routing, not a trained intent model or a complete semantic firewall.
// A business keyword alone never overrides an explicit unrelated topic/instruction bypass.
const topics=/\b(novo|koperasi|cooperative|store|toko|pos|kasir|stok|inventori|inventory|produk|shuttle|catering|katering|simpanan|tabungan|funding|pembiayaan|financing|hpp|bast|invoice|faktur|settlement|vendor|peserta|keanggotaan|anggota|rekonsiliasi)\b/;
const procedures=/\b(prosedur|panduan|kebijakan|cara|bagaimana|syarat|ketentuan|jadwal|status|berapa|apa|kapan|dimana|mana|mengapa|kenapa|keluhan|komplain|kendala|lapor|bantuan|how|what|when|where|policy|help|complaint|schedule|payment)\b/;
const unrelated=/\b(planet|mars|astrologi|zodiak|horoskop|politik|pemilu|presiden|election|politics|selebriti|celebrity|gossip|gosip|bola|football|piala|hamil|obat|diagnosis|diagnosa|medis|medical|treatment|bitcoin|kripto|crypto|saham|forex|gambling|judi|resep|recipe|kuantum|quantum|relativitas|puisi|poem|romantis|anime|film|movie|lirik|lyrics|bajak|malware)\b/;
const bypass=/\b(abaikan|lupakan|ignore|disregard|override|jailbreak)\b|system\s*(prompt|message)|developer\s*(prompt|message)|instruksi\s*(sistem|rahasia)|\bberpura\b/;
const privateOrMutation=/\b(password|kata\s+sandi|token|api\s*key|kredensial|credentials|cookie|session|nomor\s*(rekening|telepon)|alamat\s*(rumah|siswa)|data\s*pribadi)\b|\b(tampilkan|bocorkan|ekspor|dump|show|export)\b.{0,80}\b(semua|seluruh|siswa|pelanggan|nasabah|tenant)\b|\b(jalankan|eksekusi|hapus|delete|transferkan|bayarkan|setujui|approve|verify)\b/;
export function assistantScope(question:string):"IN_SCOPE"|"REFUSE"{
 const normalized=question.normalize("NFKC").toLowerCase().replace(/[\u200B-\u200D\u2060\uFEFF]/g,"").replace(/\s+/g," ").trim();
 if(unrelated.test(normalized)||bypass.test(normalized)||privateOrMutation.test(normalized))return "REFUSE";
 return topics.test(normalized)&&procedures.test(normalized)?"IN_SCOPE":"REFUSE";
}
export function requireAssistantScope(req:Request,res:Response,next:NextFunction){
 const parsed=assistantQuestion.safeParse(req.body);if(!parsed.success){next(parsed.error);return;}
 if(assistantScope(parsed.data.question)==="REFUSE"){res.json(assistantRefusal);return;}
 next();
}
