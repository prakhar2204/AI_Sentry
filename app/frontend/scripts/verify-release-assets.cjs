'use strict';
// Public release assets only. Does not access credentials or cloud accounts.
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const zlib=require('node:zlib'), assert=require('node:assert/strict'), yaml=require('js-yaml');
(async()=>{
  const release=path.resolve(__dirname,'../release');
  const version=require('../package.json').version;
  const metadata=yaml.load(fs.readFileSync(path.join(release,'latest.yml'),'utf8'));
  const name='Sentryphi-Setup-'+version+'.exe';
  assert.equal(metadata.version,version);
  assert.equal(metadata.path,name);
  assert.equal(metadata.files[0].url,name);
  const size=fs.statSync(path.join(release,name)).size;
  const digest=crypto.createHash('sha512');
  for await(const part of fs.createReadStream(path.join(release,name)))digest.update(part);
  const sha512=digest.digest('base64');
  assert.equal(metadata.sha512,sha512);
  assert.equal(metadata.files[0].sha512,sha512);
  assert.equal(metadata.files[0].size,size);
  const blockmap=JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(release,name+'.blockmap'))));
  assert.equal(String(blockmap.version),'2');
  assert.ok(blockmap.files.length>0);
  let total=0,blocks=0;
  for(const file of blockmap.files){
    assert.equal(file.sizes.length,file.checksums.length);
    assert.equal(file.offset,total);
    assert.ok(file.sizes.every(value=>Number.isInteger(value)&&value>0));
    total+=file.sizes.reduce((a,b)=>a+b,0);blocks+=file.sizes.length;
  }
  assert.equal(total,size);
  const result={version,status:'verified',platform:'Windows x64',installer:name,size,sha512,
    blockmap:{format:2,blocks,size:fs.statSync(path.join(release,name+'.blockmap')).size},
    releaseDate:metadata.releaseDate,published:false,installerExecuted:false};
  fs.writeFileSync(path.join(release,'VERIFICATION-'+version+'.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));
})().catch(error=>{console.error(error.message);process.exitCode=1;});
