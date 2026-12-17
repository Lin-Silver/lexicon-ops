'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, net, protocol, shell } = require('electron');
protocol.registerSchemesAsPrivileged([{scheme:'lexicon',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}}]);
if (!app.requestSingleInstanceLock()) app.quit();
else {
 let mainWindow;
 app.on('second-instance',()=>{if(mainWindow&&!mainWindow.isDestroyed()){if(mainWindow.isMinimized())mainWindow.restore();mainWindow.focus();}});
 app.whenReady().then(()=>{
  const root=path.resolve(app.isPackaged?path.join(process.resourcesPath,'game'):path.join(__dirname,'..','dist'));
  protocol.handle('lexicon',request=>{
   try {
    const url=new URL(request.url);
    if(url.hostname!=='game')return new Response('Not found',{status:404});
    const pathname=decodeURIComponent(url.pathname);
    if(pathname.includes('\\')||pathname.includes('\0'))return new Response('Bad path',{status:400});
    const file=path.resolve(root,pathname.replace(/^\/+/, '')||'index.html');
    if(!file.startsWith(root+path.sep))return new Response('Forbidden',{status:403});
    if(!fs.existsSync(file)||!fs.statSync(file).isFile())return new Response('Not found',{status:404});
    return net.fetch(pathToFileURL(file).toString());
   }catch{return new Response('Bad request',{status:400});}
  });
  mainWindow=new BrowserWindow({width:1440,height:900,minWidth:1024,minHeight:640,title:'LEXICON OPS · 词锋行动',autoHideMenuBar:true,backgroundColor:'#080e17',webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,backgroundThrottling:false}});
  mainWindow.webContents.on('will-navigate',(event,url)=>{if(!url.startsWith('lexicon://game/'))event.preventDefault();});
  mainWindow.webContents.setWindowOpenHandler(({url})=>{if(url.startsWith('https://'))shell.openExternal(url);return {action:'deny'};});
  const safeGraphics = process.argv.includes('--safe-graphics');
  mainWindow.loadURL(safeGraphics ? 'lexicon://game/?safe-graphics' : 'lexicon://game/');
 });
 app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});
}
