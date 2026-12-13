const express = require('express');
const initSqlJs = require('sql.js');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, '.data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true, mode: 0o700 });
class PersistentSQLite {
 constructor(database,file){this.database=database;this.file=file}
 persist(){fs.writeFileSync(this.file,Buffer.from(this.database.export()),{mode:0o600})}
 prepare(sql){const owner=this;return {
  get(...args){const stmt=owner.database.prepare(sql);try{stmt.bind(args.length===1&&Array.isArray(args[0])?args[0]:args);return stmt.step()?stmt.getAsObject():undefined}finally{stmt.free()}},
  all(...args){const stmt=owner.database.prepare(sql),rows=[];try{stmt.bind(args.length===1&&Array.isArray(args[0])?args[0]:args);while(stmt.step())rows.push(stmt.getAsObject());return rows}finally{stmt.free()}},
  run(...args){const stmt=owner.database.prepare(sql);try{stmt.bind(args.length===1&&Array.isArray(args[0])?args[0]:args);stmt.step();const changes=owner.database.getRowsModified();stmt.free();owner.persist();return {changes,lastInsertRowid:owner.database.exec('SELECT last_insert_rowid() AS id')[0]?.values[0][0]||0}}catch(e){stmt.free();throw e}}
 }}
 exec(sql){this.database.exec(sql);this.persist()}
 pragma(){return undefined}
}
let db,saveSetting;
const defaults = {
 schoolName: 'SD Negeri Klumprit 04', district: 'Kecamatan Nusawungu · Kabupaten Cilacap', year: '2027/2028',
 period: '1 Maret – 30 Mei 2027', quota: 56, phone: '(0282) 123 456', email: 'ppdb@sdnklumprit04.sch.id',
 address: 'Klumprit, Nusawungu, Kabupaten Cilacap, Jawa Tengah',
 requirements: ['Usia calon siswa minimal 6 tahun pada 1 Juli 2027', 'Akta kelahiran atau surat keterangan lahir', 'Kartu Keluarga terbaru', 'Pas foto calon siswa ukuran 3×4', 'KTP orang tua atau wali'],
 tracks: ['Zonasi', 'Afirmasi', 'Perpindahan Tugas Orang Tua'],
 announcement: 'Selamat datang di portal PPDB SD Negeri Klumprit 04. Mari tumbuh, belajar, dan berprestasi bersama!',
 announcementOpen: false, logo: '04'
};
const getSettings = () => Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map(x => [x.key, JSON.parse(x.value)]));

// A persistent signing key is generated on first run; set SESSION_SECRET in production.
const secretFile = path.join(DATA_DIR, 'session.secret');
if (!process.env.SESSION_SECRET && !fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(48), { mode: 0o600 });
const secret = process.env.SESSION_SECRET || fs.readFileSync(secretFile);
const sign = value => crypto.createHmac('sha256', secret).update(value).digest('hex');
function adminAuth(req,res,next) {
 const token = (req.headers.cookie || '').split(';').map(s=>s.trim()).find(s=>s.startsWith('ppdb_admin='))?.slice(11);
 if (!token) return res.status(401).json({error:'Sesi admin berakhir. Silakan masuk kembali.'});
 const [expires,signature] = token.split('.');
 if (!expires || Number(expires) < Date.now() || !signature || !/^[a-f0-9]{64}$/.test(signature) || !crypto.timingSafeEqual(Buffer.from(sign(expires)), Buffer.from(signature))) return res.status(401).json({error:'Sesi admin tidak valid.'});
 next();
}
app.use(express.json({limit:'1mb'}));
app.use(express.static(path.join(__dirname,'public')));
const upload = multer({
 storage: multer.diskStorage({ destination: (_,__,cb)=>cb(null,UPLOAD_DIR), filename: (_,file,cb)=>cb(null,crypto.randomUUID()+path.extname(file.originalname).toLowerCase()) }),
 limits:{fileSize:4*1024*1024,files:5},
 fileFilter: (_,file,cb)=>['application/pdf','image/jpeg','image/png'].includes(file.mimetype) ? cb(null,true) : cb(new Error('Dokumen harus berupa PDF, JPG, atau PNG.'))
});
const appFields = ['akta','kk','photo','parentId'];

app.get('/api/settings', (_,res)=>res.json(getSettings()));
app.get('/api/announcements', (_,res)=>{ const s=getSettings(); res.json({open:s.announcementOpen,message:s.announcement}); });
app.post('/api/uploads',upload.single('file'),(req,res)=>{
 try{
  const field=String(req.body?.field||'');
  if(!appFields.includes(field)||!req.file)return res.status(400).json({error:'Dokumen tidak valid.'});
  const token=crypto.randomUUID(),expires=new Date(Date.now()+60*60*1000).toISOString();
  db.prepare('INSERT INTO pending_uploads(token,field,name,path,type,size,expires_at) VALUES(?,?,?,?,?,?,?)').run(token,field,path.basename(req.file.originalname),req.file.filename,req.file.mimetype,req.file.size,expires);
  res.status(201).json({token,name:path.basename(req.file.originalname),type:req.file.mimetype,size:req.file.size});
 }catch(e){console.error(e);res.status(400).json({error:'Dokumen gagal diunggah.'})}
});
app.post('/api/applications',(req,res)=>{
 try{
  const x=req.body?.application||{},tokens=req.body?.uploads||{};
  const required=['name','birthPlace','birthDate','gender','religion','address','parentName','phone','track'];
  for(const k of required)if(!String(x[k]||'').trim())return res.status(400).json({error:'Mohon lengkapi semua data wajib.'});
  if(!/^\d{10,15}$/.test(String(x.phone).replace(/\D/g,'')))return res.status(400).json({error:'Nomor telepon harus terdiri dari 10–15 angka.'});
  if(!tokens.akta||!tokens.kk)return res.status(400).json({error:'Akta kelahiran dan Kartu Keluarga wajib diunggah.'});
  const settings=getSettings();if(!settings.tracks.includes(x.track))return res.status(400).json({error:'Jalur pendaftaran tidak tersedia.'});
  const files={};
  for(const [field,token]of Object.entries(tokens)){
   if(!appFields.includes(field)||typeof token!=='string')return res.status(400).json({error:'Daftar dokumen tidak valid.'});
   const f=db.prepare('SELECT * FROM pending_uploads WHERE token=? AND field=? AND expires_at>?').get(token,field,new Date().toISOString());
   if(!f)return res.status(400).json({error:`Unggahan ${field} kedaluwarsa. Silakan unggah kembali.`});
   files[field]={name:f.name,path:f.path,type:f.type,size:f.size};
  }
  const now=new Date(),sequence=db.prepare('SELECT COUNT(*) AS total FROM applications').get().total+1,regNo=`PPDB-${settings.year.slice(0,4)}-${String(sequence).padStart(6,'0')}`;
  db.prepare('INSERT INTO applications(reg_no,created_at,student,parent,address,track,files) VALUES(?,?,?,?,?,?,?)').run(regNo,now.toISOString(),JSON.stringify({name:x.name,birthPlace:x.birthPlace,birthDate:x.birthDate,gender:x.gender,religion:x.religion,nisn:x.nisn||'',previousSchool:x.previousSchool||''}),JSON.stringify({name:x.parentName,phone:x.phone,email:x.email||'',relationship:x.relationship||'Orang tua'}),x.address,x.track,JSON.stringify(files));
  for(const token of Object.values(tokens))db.prepare('DELETE FROM pending_uploads WHERE token=?').run(token);
  res.status(201).json({registrationNo:regNo,createdAt:now.toISOString(),student:x.name,track:x.track});
 }catch(e){console.error(e);res.status(400).json({error:'Data pendaftaran tidak dapat disimpan. Periksa kembali formulir.'})}
});
app.get('/api/applications/lookup/:regNo', (req,res)=>{
 const row=db.prepare('SELECT reg_no,created_at,student,parent,track,status,note FROM applications WHERE upper(reg_no)=upper(?)').get(req.params.regNo);
 const entered=String(req.query.phone||'').replace(/\D/g,'');
 const stored=row?JSON.parse(row.parent).phone.replace(/\D/g,''):'';
 if(!row || !entered || entered!==stored) return res.status(404).json({error:'Nomor pendaftaran atau nomor WhatsApp tidak cocok.'});
 const student=JSON.parse(row.student); res.json({reg_no:row.reg_no,created_at:row.created_at,student:student.name,track:row.track,status:row.status,note:row.note});
});
const loginAttempts = new Map();
app.post('/api/admin/login', (req,res)=>{
 const ip=req.ip || req.socket.remoteAddress || 'unknown';
 const attempts=loginAttempts.get(ip) || {count:0,until:0};
 if(attempts.until>Date.now()) return res.status(429).json({error:'Terlalu banyak percobaan. Coba kembali beberapa menit lagi.'});
 const password=String(req.body?.password||'');
 if(process.env.NODE_ENV==='production'&&!process.env.ADMIN_PASSWORD) return res.status(503).json({error:'Admin belum dikonfigurasi. Hubungi pengelola aplikasi.'});
 const configured=process.env.ADMIN_PASSWORD || 'Klumprit04!';
 const a=crypto.createHash('sha256').update(password).digest(), b=crypto.createHash('sha256').update(configured).digest();
 if(!crypto.timingSafeEqual(a,b)) { attempts.count++; if(attempts.count>=8) attempts.until=Date.now()+10*60*1000; loginAttempts.set(ip,attempts); return res.status(401).json({error:'Kata sandi tidak sesuai.'}); }
 loginAttempts.delete(ip);
 const expires=String(Date.now()+8*60*60*1000); const secure=process.env.NODE_ENV==='production' ? '; Secure' : '';
 res.setHeader('Set-Cookie',`ppdb_admin=${expires}.${sign(expires)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secure}`);
 res.json({ok:true});
});
app.post('/api/admin/logout',adminAuth,(_,res)=>{res.setHeader('Set-Cookie','ppdb_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');res.json({ok:true});});
app.get('/api/admin/me',adminAuth,(_,res)=>res.json({ok:true}));
app.get('/api/admin/applications',adminAuth,(_,res)=>{
 const rows=db.prepare('SELECT * FROM applications ORDER BY created_at DESC').all().map(r=>({...r,student:JSON.parse(r.student),parent:JSON.parse(r.parent),files:JSON.parse(r.files)}));
 res.json(rows);
});
app.patch('/api/admin/applications/:regNo',adminAuth,(req,res)=>{
 const allowed=['Menunggu','Diterima','Perlu perbaikan'];
 const {status,note}=req.body||{}; if(!allowed.includes(status)) return res.status(400).json({error:'Status tidak valid.'});
 const result=db.prepare('UPDATE applications SET status=?,note=? WHERE reg_no=?').run(status,String(note||'').slice(0,500),req.params.regNo);
 if(!result.changes) return res.status(404).json({error:'Pendaftar tidak ditemukan.'}); res.json({ok:true});
});
app.get('/api/admin/settings',adminAuth,(_,res)=>res.json(getSettings()));
app.put('/api/admin/settings',adminAuth,(req,res)=>{
 const allowed=Object.keys(defaults); for(const k of allowed) if(req.body[k]!==undefined) saveSetting.run(k,JSON.stringify(req.body[k])); res.json(getSettings());
});
app.get('/api/admin/documents/:regNo/:field',adminAuth,(req,res)=>{
 const row=db.prepare('SELECT files FROM applications WHERE reg_no=?').get(req.params.regNo);
 const file=row && JSON.parse(row.files)[req.params.field]; if(!file) return res.status(404).send('Dokumen tidak ditemukan.');
 const full=path.join(UPLOAD_DIR,path.basename(file.path)); if(!fs.existsSync(full)) return res.status(404).send('Berkas tidak tersedia.');
 res.setHeader('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`);res.setHeader('X-Content-Type-Options','nosniff');res.type(file.type).sendFile(full);
});
app.use((err,req,res,next)=>{console.error(err.message);if(res.headersSent)return next(err);res.status(400).json({error:err.message||'Permintaan tidak dapat diproses.'});});
initSqlJs().then(SQL=>{
 const dbFile=path.join(DATA_DIR,'ppdb.sqlite');
 const database=fs.existsSync(dbFile)?new SQL.Database(new Uint8Array(fs.readFileSync(dbFile))):new SQL.Database();
 db=new PersistentSQLite(database,dbFile);
 db.exec(`CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT, reg_no TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL,
  student TEXT NOT NULL, parent TEXT NOT NULL, address TEXT NOT NULL, track TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Menunggu', note TEXT DEFAULT '', files TEXT NOT NULL DEFAULT '{}'
 ); CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS pending_uploads (token TEXT PRIMARY KEY, field TEXT NOT NULL, name TEXT NOT NULL, path TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, expires_at TEXT NOT NULL);`);
 const getSetting=db.prepare('SELECT value FROM settings WHERE key=?');
 for(const [k,v] of Object.entries(defaults)) if(!getSetting.get(k)) db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(k,JSON.stringify(v));
 saveSetting=db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
 app.listen(PORT,'0.0.0.0',()=>console.log(`PPDB SD Negeri Klumprit 04 running on http://0.0.0.0:${PORT}`));
}).catch(err=>{console.error('Database initialization failed:',err);process.exit(1)});
