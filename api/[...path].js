const express=require('express');
const {Pool}=require('pg');
const multer=require('multer');
const crypto=require('crypto');
const path=require('path');

const app=express();
app.use(express.json({limit:'1mb'}));
const defaults={
 schoolName:'SD Negeri Klumprit 04',district:'Kecamatan Nusawungu · Kabupaten Cilacap',year:'2027/2028',
 period:'1 Maret – 30 Mei 2027',quota:56,phone:'(0282) 123 456',email:'ppdb@sdnklumprit04.sch.id',
 address:'Klumprit, Nusawungu, Kabupaten Cilacap, Jawa Tengah',
 requirements:['Usia calon siswa minimal 6 tahun pada 1 Juli 2027','Akta kelahiran atau surat keterangan lahir','Kartu Keluarga terbaru','Pas foto calon siswa ukuran 3×4','KTP orang tua atau wali'],
 tracks:['Zonasi','Afirmasi','Perpindahan Tugas Orang Tua'],
 announcement:'Selamat datang di portal PPDB SD Negeri Klumprit 04. Mari tumbuh, belajar, dan berprestasi bersama!',announcementOpen:false,logo:'04'
};
const fields=['akta','kk','photo','parentId'];
let pool,initPromise;
async function database(){
 const url=process.env.POSTGRES_URL||process.env.DATABASE_URL;
 if(!url)throw Object.assign(new Error('Basis data belum terhubung. Hubungkan Neon/Postgres dan set POSTGRES_URL di Vercel.'),{status:503});
 if(!pool)pool=new Pool({connectionString:url,ssl:/localhost|127\.0\.0\.1/.test(url)?false:{rejectUnauthorized:false},max:5,idleTimeoutMillis:10000,connectionTimeoutMillis:5000});
 if(!initPromise)initPromise=(async()=>{
  await pool.query(`CREATE SEQUENCE IF NOT EXISTS ppdb_reg_seq START 1;
   CREATE TABLE IF NOT EXISTS ppdb_settings(key text PRIMARY KEY,value jsonb NOT NULL);
   CREATE TABLE IF NOT EXISTS ppdb_applications(id bigserial PRIMARY KEY,reg_no text UNIQUE NOT NULL,created_at timestamptz NOT NULL,student jsonb NOT NULL,parent jsonb NOT NULL,address text NOT NULL,track text NOT NULL,status text NOT NULL DEFAULT 'Menunggu',note text NOT NULL DEFAULT '');
   CREATE TABLE IF NOT EXISTS ppdb_pending_uploads(token uuid PRIMARY KEY,field text NOT NULL,name text NOT NULL,type text NOT NULL,size integer NOT NULL,content bytea NOT NULL,expires_at timestamptz NOT NULL);
   CREATE TABLE IF NOT EXISTS ppdb_documents(reg_no text NOT NULL REFERENCES ppdb_applications(reg_no) ON DELETE CASCADE,field text NOT NULL,name text NOT NULL,type text NOT NULL,size integer NOT NULL,content bytea NOT NULL,PRIMARY KEY(reg_no,field));
   CREATE INDEX IF NOT EXISTS ppdb_apps_created_idx ON ppdb_applications(created_at DESC);
   CREATE INDEX IF NOT EXISTS ppdb_pending_expiry_idx ON ppdb_pending_uploads(expires_at);`);
  for(const [key,value]of Object.entries(defaults))await pool.query('INSERT INTO ppdb_settings(key,value) VALUES($1,$2::jsonb) ON CONFLICT(key) DO NOTHING',[key,JSON.stringify(value)]);
 })();
 try{await initPromise}catch(e){initPromise=null;throw e}
 return pool;
}
function sign(value){const secret=process.env.SESSION_SECRET;if(!secret)throw Object.assign(new Error('SESSION_SECRET belum diatur di Vercel.'),{status:503});return crypto.createHmac('sha256',secret).update(value).digest('hex')}
function requireAdmin(req,res,next){
 const token=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('ppdb_admin='))?.slice(11);
 if(!token)return res.status(401).json({error:'Sesi admin berakhir. Silakan masuk kembali.'});
 const [expires,sig]=token.split('.');
 if(!expires||Number(expires)<Date.now()||!/^[a-f0-9]{64}$/.test(sig||''))return res.status(401).json({error:'Sesi admin tidak valid.'});
 try{if(!crypto.timingSafeEqual(Buffer.from(sign(expires)),Buffer.from(sig)))return res.status(401).json({error:'Sesi admin tidak valid.'})}catch{return res.status(401).json({error:'Sesi admin tidak valid.'})}
 next();
}
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:4*1024*1024,files:1},fileFilter:(_,f,cb)=>['application/pdf','image/jpeg','image/png'].includes(f.mimetype)?cb(null,true):cb(new Error('Dokumen harus berupa PDF, JPG, atau PNG.'))});
const asyncRoute=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
const readSettings=async db=>Object.fromEntries((await db.query('SELECT key,value FROM ppdb_settings')).rows.map(r=>[r.key,r.value]));

app.get('/api/settings',asyncRoute(async(_,res)=>res.json(await readSettings(await database()))));
app.get('/api/announcements',asyncRoute(async(_,res)=>{const s=await readSettings(await database());res.json({open:s.announcementOpen,message:s.announcement})}));
app.post('/api/uploads',upload.single('file'),asyncRoute(async(req,res)=>{
 const db=await database(),field=String(req.body?.field||'');
 if(!fields.includes(field)||!req.file)return res.status(400).json({error:'Dokumen tidak valid.'});
 const token=crypto.randomUUID(),name=path.basename(req.file.originalname);
 await db.query('DELETE FROM ppdb_pending_uploads WHERE expires_at<now()');
 await db.query('INSERT INTO ppdb_pending_uploads(token,field,name,type,size,content,expires_at) VALUES($1,$2,$3,$4,$5,$6,now()+interval \'1 hour\')',[token,field,name,req.file.mimetype,req.file.size,req.file.buffer]);
 res.status(201).json({token,name,type:req.file.mimetype,size:req.file.size});
}));
app.post('/api/applications',asyncRoute(async(req,res)=>{
 const db=await database(),x=req.body?.application||{},uploads=req.body?.uploads||{};
 for(const key of ['name','birthPlace','birthDate','gender','religion','address','parentName','phone','track'])if(!String(x[key]||'').trim())return res.status(400).json({error:'Mohon lengkapi semua data wajib.'});
 if(!/^\d{10,15}$/.test(String(x.phone).replace(/\D/g,'')))return res.status(400).json({error:'Nomor telepon harus terdiri dari 10–15 angka.'});
 if(!uploads.akta||!uploads.kk)return res.status(400).json({error:'Akta kelahiran dan Kartu Keluarga wajib diunggah.'});
 const settings=await readSettings(db);if(!settings.tracks.includes(x.track))return res.status(400).json({error:'Jalur pendaftaran tidak tersedia.'});
 const entries=Object.entries(uploads);if(entries.some(([k,v])=>!fields.includes(k)||typeof v!=='string'))return res.status(400).json({error:'Daftar dokumen tidak valid.'});
 const tokens=entries.map(([,v])=>v);if(new Set(tokens).size!==tokens.length)return res.status(400).json({error:'Dokumen duplikat tidak valid.'});
 const pending=(await db.query('SELECT * FROM ppdb_pending_uploads WHERE token=ANY($1::uuid[]) AND expires_at>now()', [tokens])).rows;
 if(pending.length!==entries.length)return res.status(400).json({error:'Unggahan kedaluwarsa. Silakan unggah kembali.'});
 const byToken=new Map(pending.map(f=>[f.token,f]));for(const [field,token]of entries)if(byToken.get(token)?.field!==field)return res.status(400).json({error:'Jenis dokumen tidak sesuai.'});
 const client=await db.connect();
 try{
  await client.query('BEGIN');const sequence=Number((await client.query("SELECT nextval('ppdb_reg_seq') AS value")).rows[0].value);const year=String(settings.year).slice(0,4),regNo=`PPDB-${year}-${String(sequence).padStart(6,'0')}`,createdAt=new Date();
  const student={name:x.name,birthPlace:x.birthPlace,birthDate:x.birthDate,gender:x.gender,religion:x.religion,nisn:x.nisn||'',previousSchool:x.previousSchool||''};
  const parent={name:x.parentName,phone:x.phone,email:x.email||'',relationship:x.relationship||'Orang tua'};
  await client.query('INSERT INTO ppdb_applications(reg_no,created_at,student,parent,address,track) VALUES($1,$2,$3::jsonb,$4::jsonb,$5,$6)',[regNo,createdAt,JSON.stringify(student),JSON.stringify(parent),x.address,x.track]);
  for(const [field,token]of entries){const f=byToken.get(token);await client.query('INSERT INTO ppdb_documents(reg_no,field,name,type,size,content) VALUES($1,$2,$3,$4,$5,$6)',[regNo,field,f.name,f.type,f.size,f.content])}
  await client.query('DELETE FROM ppdb_pending_uploads WHERE token=ANY($1::uuid[])',[tokens]);await client.query('COMMIT');
  res.status(201).json({registrationNo:regNo,createdAt:createdAt.toISOString(),student:x.name,track:x.track});
 }catch(err){await client.query('ROLLBACK');throw err}finally{client.release()}
}));
app.get('/api/applications/lookup/:regNo',asyncRoute(async(req,res)=>{
 const db=await database(),r=(await db.query('SELECT reg_no,created_at,student,parent,track,status,note FROM ppdb_applications WHERE upper(reg_no)=upper($1)',[req.params.regNo])).rows[0];
 const phone=String(req.query.phone||'').replace(/\D/g,''),stored=r?String(r.parent.phone||'').replace(/\D/g,''):'';
 if(!r||!phone||phone!==stored)return res.status(404).json({error:'Nomor pendaftaran atau nomor WhatsApp tidak cocok.'});
 res.json({reg_no:r.reg_no,created_at:r.created_at,student:r.student.name,track:r.track,status:r.status,note:r.note});
}));
const loginAttempts=new Map();
app.post('/api/admin/login',asyncRoute(async(req,res)=>{
 const ip=req.ip||'unknown',attempt=loginAttempts.get(ip)||{count:0,until:0};if(attempt.until>Date.now())return res.status(429).json({error:'Terlalu banyak percobaan. Coba kembali beberapa menit lagi.'});
 if(!process.env.ADMIN_PASSWORD||!process.env.SESSION_SECRET)return res.status(503).json({error:'Admin belum dikonfigurasi di Vercel.'});
 const a=crypto.createHash('sha256').update(String(req.body?.password||'')).digest(),b=crypto.createHash('sha256').update(process.env.ADMIN_PASSWORD).digest();
 if(!crypto.timingSafeEqual(a,b)){attempt.count++;if(attempt.count>=8)attempt.until=Date.now()+10*60*1000;loginAttempts.set(ip,attempt);return res.status(401).json({error:'Kata sandi tidak sesuai.'})}
 loginAttempts.delete(ip);const expires=String(Date.now()+8*60*60*1000);res.setHeader('Set-Cookie',`ppdb_admin=${expires}.${sign(expires)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=28800`);res.json({ok:true});
}));
app.post('/api/admin/logout',requireAdmin,(_,res)=>{res.setHeader('Set-Cookie','ppdb_admin=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0');res.json({ok:true})});
app.get('/api/admin/me',requireAdmin,(_,res)=>res.json({ok:true}));
app.get('/api/admin/applications',requireAdmin,asyncRoute(async(_,res)=>{
 const db=await database(),rows=(await db.query('SELECT * FROM ppdb_applications ORDER BY created_at DESC')).rows,docs=(await db.query('SELECT reg_no,field,name,type,size FROM ppdb_documents')).rows;
 const grouped=new Map();for(const d of docs){if(!grouped.has(d.reg_no))grouped.set(d.reg_no,{});grouped.get(d.reg_no)[d.field]={name:d.name,type:d.type,size:d.size}}
 res.json(rows.map(r=>({...r,files:grouped.get(r.reg_no)||{}})));
}));
app.patch('/api/admin/applications/:regNo',requireAdmin,asyncRoute(async(req,res)=>{
 const allowed=['Menunggu','Diterima','Perlu perbaikan'],{status,note}=req.body||{};if(!allowed.includes(status))return res.status(400).json({error:'Status tidak valid.'});
 const result=await(await database()).query('UPDATE ppdb_applications SET status=$1,note=$2 WHERE reg_no=$3',[status,String(note||'').slice(0,500),req.params.regNo]);if(!result.rowCount)return res.status(404).json({error:'Pendaftar tidak ditemukan.'});res.json({ok:true});
}));
app.get('/api/admin/settings',requireAdmin,asyncRoute(async(_,res)=>res.json(await readSettings(await database()))));
app.put('/api/admin/settings',requireAdmin,asyncRoute(async(req,res)=>{
 const db=await database();for(const key of Object.keys(defaults))if(req.body[key]!==undefined)await db.query('INSERT INTO ppdb_settings(key,value) VALUES($1,$2::jsonb) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value',[key,JSON.stringify(req.body[key])]);res.json(await readSettings(db));
}));
app.get('/api/admin/documents/:regNo/:field',requireAdmin,asyncRoute(async(req,res)=>{
 const d=(await(await database()).query('SELECT name,type,content FROM ppdb_documents WHERE reg_no=$1 AND field=$2',[req.params.regNo,req.params.field])).rows[0];if(!d)return res.status(404).send('Dokumen tidak ditemukan.');
 res.setHeader('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(d.name)}`);res.setHeader('X-Content-Type-Options','nosniff');res.type(d.type).send(d.content);
}));
app.use((err,req,res,next)=>{console.error('PPDB API:',err.message);if(res.headersSent)return next(err);res.status(err.status||400).json({error:err.status===503?err.message:(err.message||'Permintaan tidak dapat diproses.')})});
module.exports=app;
