// Single-file WebView2 player for a prepared game site.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

static class Program {
    internal static readonly JavaScriptSerializer Json=new JavaScriptSerializer {MaxJsonLength=16*1024*1024,RecursionLimit=128};
    internal static readonly object PayloadLock=new object();
    internal static ZipArchive Payload;
    internal static Dictionary<string,object> Manifest;
    internal static string Cache,Data;
    internal static string Hash(byte[] bytes) {using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","").ToLowerInvariant();}
    internal static string HashFile(string path) {using(var stream=File.OpenRead(path))using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").ToLowerInvariant();}
    internal static bool HasEntry(string name) {lock(PayloadLock)return Payload.GetEntry(name)!=null;}
    internal static long EntryLength(string name) {lock(PayloadLock){var entry=Payload.GetEntry(name);return entry==null?-1:entry.Length;}}
    internal static byte[] Bytes(string name) {
        lock(PayloadLock){
            var entry=Payload.GetEntry(name);if(entry==null)throw new InvalidDataException("Missing application resource.");
            if(entry.Length==0)return new byte[0];
            if(entry.Length>0&&entry.Length<=Int32.MaxValue){
                int length=(int)entry.Length;
                byte[] buffer=new byte[length];
                using(var input=entry.Open()){
                    int offset=0,read;
                    while(offset<length&&(read=input.Read(buffer,offset,length-offset))>0)offset+=read;
                    if(offset==length)return buffer;
                    byte[] exact=new byte[offset];Buffer.BlockCopy(buffer,0,exact,0,offset);return exact;
                }
            }
            using(var input=entry.Open())using(var output=new MemoryStream()){input.CopyTo(output);return output.ToArray();}
        }
    }
    internal static string Text(string name) {return Encoding.UTF8.GetString(Bytes(name));}
    static Dictionary<string,object> Object(string value){return Json.Deserialize<Dictionary<string,object>>(value);}
    internal static void SafeDirectory(string directory){
        Directory.CreateDirectory(directory);
        for(var item=new DirectoryInfo(directory);item!=null;item=item.Parent)if((item.Attributes&FileAttributes.ReparsePoint)!=0)throw new IOException("Application data must not use a redirected directory.");
    }
    static void EnsureHostFile(string name,string expected){
        if(Path.GetFileName(name)!=name)throw new InvalidDataException();
        string target=Path.Combine(Cache,name);
        if(File.Exists(target)){
            if((File.GetAttributes(target)&FileAttributes.ReparsePoint)!=0||HashFile(target)!=expected)throw new IOException("Host cache integrity failure. Use a new build cache.");
            return;
        }
        byte[] bytes=Bytes("host/"+name);if(Hash(bytes)!=expected)throw new InvalidDataException("Host resource integrity failure.");
        string temporary=target+"."+Guid.NewGuid().ToString("N")+".tmp";
        using(var output=new FileStream(temporary,FileMode.CreateNew,FileAccess.Write,FileShare.None)){output.Write(bytes,0,bytes.Length);output.Flush(true);}
        try{File.Move(temporary,target);}catch(IOException){if(!File.Exists(target)||HashFile(target)!=expected)throw;File.Delete(temporary);}
    }
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern bool SetDllDirectory(string value);
    [DllImport("user32.dll")]static extern bool SetProcessDPIAware();
    [STAThread]static void Main(){
        Mutex mutex=null;bool owns=false;
        try{
            var assembly=Assembly.GetExecutingAssembly();
            Payload=new ZipArchive(assembly.GetManifestResourceStream("payload"),ZipArchiveMode.Read);
            Manifest=Object(Text("manifest.json"));
            string appId=(string)Manifest["applicationId"];
            if(!System.Text.RegularExpressions.Regex.IsMatch(appId,"^[a-f0-9]{32}$"))throw new InvalidDataException();
            mutex=new Mutex(false,"Local\\GandiPackagerWebView2-"+appId);
            try{owns=mutex.WaitOne(0);}catch(AbandonedMutexException){owns=true;}
            if(!owns){MessageBox.Show("应用已在运行。", "播放器");return;}
            string root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"GandiPackager","WebView2");
            Data=Path.Combine(root,appId);SafeDirectory(Data);
            string buildId=(string)Manifest["buildId"];if(!System.Text.RegularExpressions.Regex.IsMatch(buildId,"^[a-f0-9]{64}$"))throw new InvalidDataException();
            Cache=Path.Combine(root,"cache",buildId);SafeDirectory(Cache);
            var files=(Dictionary<string,object>)Manifest["extract"];
            foreach(var file in files)EnsureHostFile(file.Key,(string)file.Value);
            AssemblyResolveEventHandler();
            if(!SetDllDirectory(Cache))throw new IOException("Unable to load browser dependencies.");
            SetProcessDPIAware();Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);Run();
        }catch(Exception error){
            MessageBox.Show("播放器启动失败（"+error.GetType().Name+"）。请确认已安装 Microsoft Edge WebView2 Runtime。", "播放器",MessageBoxButtons.OK,MessageBoxIcon.Error);
        }finally{if(owns)mutex.ReleaseMutex();if(mutex!=null)mutex.Dispose();if(Payload!=null)Payload.Dispose();}
    }
    static void AssemblyResolveEventHandler(){AppDomain.CurrentDomain.AssemblyResolve+=(sender,args)=>{
        string name=new AssemblyName(args.Name).Name+".dll";
        if(name!="Microsoft.Web.WebView2.Core.dll"&&name!="Microsoft.Web.WebView2.WinForms.dll")return null;
        return Assembly.Load(File.ReadAllBytes(Path.Combine(Cache,name)));
    };}
    [MethodImpl(MethodImplOptions.NoInlining)]static void Run(){CoreWebView2Environment.SetLoaderDllFolderPath(Cache);Application.Run(new Player());}
}

sealed class Player:Form {
    const string Origin="https://project.gandipackager.invalid";
    const string Index=Origin+"/index.html";
    // A separately registrable site, so the game frame gets its own browser
    // process. ".invalid" is not a public suffix: gandipackager.invalid would
    // count as the same site as game.gandipackager.invalid.
    const string GameOrigin="https://gandipackager-game.invalid";
    const string Game=GameOrigin+"/game.html";
    readonly WebView2 browser=new WebView2();
    readonly Dictionary<string,object> settings;
    readonly Color startupBackground;
    CoreWebView2Environment environment;
    bool closing,ready,fullscreen,allowShow,started;FormWindowState savedState;FormBorderStyle savedBorder;Rectangle savedBounds;
    readonly System.Windows.Forms.Timer startup=new System.Windows.Forms.Timer {Interval=30000};
    readonly System.Windows.Forms.Timer revealFallback=new System.Windows.Forms.Timer {Interval=3000};
    static Color ParseBackground(Dictionary<string,object> data){
        object raw;
        if(data.TryGetValue("backgroundColor",out raw)){
            string hex=raw as string;
            if(hex!=null&&System.Text.RegularExpressions.Regex.IsMatch(hex,"^#[0-9a-fA-F]{6}$")){
                return Color.FromArgb(Convert.ToInt32(hex.Substring(1,2),16),Convert.ToInt32(hex.Substring(3,2),16),Convert.ToInt32(hex.Substring(5,2),16));
            }
        }
        return Color.FromArgb(44,44,54);
    }
    internal Player(){
        settings=Program.Json.Deserialize<Dictionary<string,object>>(Program.Text("application.json"));
        startupBackground=ParseBackground(settings);
        Text=(string)settings["title"];ClientSize=new Size(Convert.ToInt32(settings["width"]),Convert.ToInt32(settings["height"]));
        MinimumSize=new Size(376,359);StartPosition=FormStartPosition.CenterScreen;BackColor=startupBackground;
        if((string)settings["windowControls"]=="frameless")FormBorderStyle=FormBorderStyle.None;
        if(Program.HasEntry("application.ico"))using(var stream=new MemoryStream(Program.Bytes("application.ico")))Icon=new Icon(stream);
        browser.BackColor=startupBackground;browser.DefaultBackgroundColor=startupBackground;
        Controls.Add(browser);browser.Dock=DockStyle.Fill;
        FormClosed+=delegate{Stop();};
        Resize+=delegate{VisibilityChanged();};VisibleChanged+=delegate{VisibilityChanged();};
        startup.Tick+=delegate{startup.Stop();Fail("STARTUP_TIMEOUT");};
        revealFallback.Tick+=delegate{revealFallback.Stop();RevealWindow();};
    }
    protected override void SetVisibleCore(bool value){
        if(!allowShow){
            value=false;
            if(!IsHandleCreated)CreateHandle();
            if(!started){started=true;BeginInvoke(new Action(async()=>await Initialize()));}
        }
        base.SetVisibleCore(value);
    }
    void RevealWindow(){
        if(allowShow||closing)return;
        revealFallback.Stop();
        allowShow=true;
        CenterToScreen();
        string mode=(string)settings["windowMode"];if(mode=="maximize")WindowState=FormWindowState.Maximized;else if(mode=="fullscreen")SetFullscreen(true);
        Show();
        Activate();
    }
    async Task Initialize(){
        try{
            var options=new CoreWebView2EnvironmentOptions("--disable-background-timer-throttling --disable-renderer-backgrounding --autoplay-policy=no-user-gesture-required");
            environment=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Program.Data,"browser"),options);
            await browser.EnsureCoreWebView2Async(environment);
            browser.DefaultBackgroundColor=startupBackground;
            Configure(browser.CoreWebView2);
            browser.CoreWebView2.WebMessageReceived+=(sender,args)=>MainMessage(args);
            browser.CoreWebView2.NewWindowRequested+=(sender,args)=>{args.Handled=true;OpenExternal(args.Uri);};
            browser.CoreWebView2.NavigationStarting+=(sender,args)=>{if(args.Uri!=Index)args.Cancel=true;};
            browser.CoreWebView2.NavigationCompleted+=(sender,args)=>{
                startup.Stop();
                if(args.IsSuccess)RevealWindow();else Fail("NAVIGATION_FAILED");
            };
            browser.CoreWebView2.PermissionRequested+=(sender,args)=>{
                if(args.PermissionKind==CoreWebView2PermissionKind.Camera||args.PermissionKind==CoreWebView2PermissionKind.Microphone||args.PermissionKind==CoreWebView2PermissionKind.ClipboardRead){
                    args.State=MessageBox.Show(this,"作品请求使用"+(args.PermissionKind==CoreWebView2PermissionKind.Camera?"摄像头":args.PermissionKind==CoreWebView2PermissionKind.Microphone?"麦克风":"剪贴板")+"，是否允许？","权限请求",MessageBoxButtons.YesNo,MessageBoxIcon.Question)==DialogResult.Yes?CoreWebView2PermissionState.Allow:CoreWebView2PermissionState.Deny;
                }else args.State=CoreWebView2PermissionState.Deny;
                args.SavesInProfile=false;
            };
            browser.CoreWebView2.ProcessFailed+=(sender,args)=>Fail("BROWSER_PROCESS_FAILED");
            await browser.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(Program.Text("preload.js"));
            ready=true;
            startup.Start();revealFallback.Start();browser.CoreWebView2.Navigate(Index);
        }catch{Fail("BROWSER_STARTUP_FAILED");}
    }
    void Configure(CoreWebView2 core){
        core.Settings.AreHostObjectsAllowed=false;core.Settings.AreDefaultContextMenusEnabled=true;core.Settings.IsStatusBarEnabled=false;
        core.Settings.AreDevToolsEnabled=true;core.Settings.IsWebMessageEnabled=true;core.Settings.IsPasswordAutosaveEnabled=false;core.Settings.IsGeneralAutofillEnabled=false;
        core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All,CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested+=(sender,args)=>{
            try{
                var uri=new Uri(args.Request.Uri);
                string authority=uri.GetLeftPart(UriPartial.Authority);
                if(authority==GameOrigin){
                    // The game origin serves exactly one document. It cannot
                    // read the packaged host from this origin.
                    string game=Uri.UnescapeDataString(uri.AbsolutePath.TrimStart('/'));
                    if(game!="game.html"){Respond(args,null,404,"text/plain");return;}
                    if(!Program.HasEntry("site/game.html")){Respond(args,null,404,"text/plain");return;}
                    Respond(args,Program.Bytes("site/game.html"),200,Mime("game.html"));return;
                }
                if(authority==Origin){
                    string name=Uri.UnescapeDataString(uri.AbsolutePath.TrimStart('/'));if(name.Length==0)name="index.html";
                    if(name.Contains("\\")||name.Contains("\0")||Array.IndexOf(name.Split('/'),"..")>=0){Respond(args,null,403,"text/plain");return;}
                    // Never serve the guest document from the host origin.
                    if(name=="game.html"){Respond(args,null,403,"text/plain");return;}
                    long entryLen=Program.EntryLength("site/"+name);
                    if(entryLen<0){Respond(args,null,404,"text/plain");return;}
                    if(args.Request.Method=="HEAD"){RespondHead(args,entryLen,Mime(name));return;}
                    if(entryLen>65536){
                        var deferral=args.GetDeferral();
                        string resPath="site/"+name,mime=Mime(name);
                        Task.Run(()=>{
                            byte[] data=null;bool ok=false;
                            try{data=Program.Bytes(resPath);ok=true;}catch{}
                            try{BeginInvoke(new Action(()=>{try{if(!closing)Respond(args,ok?data:null,ok?200:400,ok?mime:"text/plain");}finally{deferral.Complete();}}));}
                            catch{try{deferral.Complete();}catch{}}
                        });
                        return;
                    }
                    Respond(args,Program.Bytes("site/"+name),200,Mime(name));
                }
            }catch{Respond(args,null,400,"text/plain");}
        };
        core.DownloadStarting+=(sender,args)=>{
            using(var save=new SaveFileDialog {FileName=Path.GetFileName(args.ResultFilePath),OverwritePrompt=true}){
                if(save.ShowDialog(this)==DialogResult.OK){args.ResultFilePath=save.FileName;args.Handled=true;}else args.Cancel=true;
            }
        };
    }
    void RespondHead(CoreWebView2WebResourceRequestedEventArgs args,long size,string mime){
        args.Response=environment.CreateWebResourceResponse(new MemoryStream(),200,"OK","Content-Type: "+mime+"\r\nContent-Length: "+size+"\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff");
    }
    void Respond(CoreWebView2WebResourceRequestedEventArgs args,byte[] bytes,int status,string mime){
        bytes=bytes??new byte[0];long total=bytes.LongLength,start=0,end=total-1;
        string extra="";
        if(status==200&&args.Request.Headers.Contains("Range")){
            string range=args.Request.Headers.GetHeader("Range");
            var match=System.Text.RegularExpressions.Regex.Match(range,"^bytes=([0-9]*)-([0-9]*)$");
            long first,last;
            if(!match.Success||total==0||(match.Groups[1].Value==""&&match.Groups[2].Value==""))status=416;
            else if(match.Groups[1].Value==""){
                if(!Int64.TryParse(match.Groups[2].Value,out last)||last<=0)status=416;else start=Math.Max(0,total-last);
            }else if(!Int64.TryParse(match.Groups[1].Value,out first)||first>=total)status=416;
            else{start=first;if(match.Groups[2].Value!=""){if(!Int64.TryParse(match.Groups[2].Value,out last)||last<start)status=416;else end=Math.Min(end,last);}}
            if(status==200){status=206;extra="\r\nContent-Range: bytes "+start+"-"+end+"/"+total;}
            else extra="\r\nContent-Range: bytes */"+total;
        }
        long size=status==416?0:Math.Max(0,end-start+1);
        var stream=args.Request.Method=="HEAD"?new MemoryStream():new MemoryStream(bytes,(int)start,(int)size,false);
        args.Response=environment.CreateWebResourceResponse(stream,status,status==200?"OK":status==206?"Partial Content":"Unavailable","Content-Type: "+mime+"\r\nContent-Length: "+size+"\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff"+extra);
    }
    static string Mime(string file){
        switch(Path.GetExtension(file).ToLowerInvariant()){
            case ".html":return "text/html; charset=utf-8";case ".js":case ".mjs":return "text/javascript; charset=utf-8";
            case ".css":return "text/css; charset=utf-8";case ".json":return "application/json";case ".svg":return "image/svg+xml";
            case ".png":return "image/png";case ".jpg":case ".jpeg":return "image/jpeg";case ".gif":return "image/gif";
            case ".wasm":return "application/wasm";case ".mp3":return "audio/mpeg";case ".wav":return "audio/wav";
            case ".ogg":return "audio/ogg";case ".woff2":return "font/woff2";case ".ttf":return "font/ttf";
            case ".mp4":return "video/mp4";case ".webm":return "video/webm";case ".woff":return "font/woff";
            default:return "application/octet-stream";
        }
    }
    void MainMessage(CoreWebView2WebMessageReceivedEventArgs message){
        if(!ready||closing||message.Source!=Index||browser.CoreWebView2.Source!=Index)return;
        int id=0;
        try{
            string raw=message.WebMessageAsJson;if(raw.Length>65536)return;
            var request=Program.Json.Deserialize<Dictionary<string,object>>(raw);
            if(request==null||request.Count!=4||!Object.Equals(request["type"],"call")||!(request["id"] is int))return;
            id=(int)request["id"];if(id<1)return;
            var args=request["args"] as IList;if(args==null)throw new InvalidDataException();
            object value;
            switch(request["channel"] as string){
                case "app:state":
                    if(args.Count!=0)throw new InvalidDataException();
                    value=new {visible=Visible&&WindowState!=FormWindowState.Minimized,fullscreen=fullscreen,capabilities=new {fullscreen=true,orientation=false,close=true}};
                    break;
                case "app:control":
                    if(args.Count!=2)throw new InvalidDataException();
                    value=AppControl(args[0] as string,args[1]);break;
                case "app:open-external":
                    if(args.Count!=1||!(args[0] is string))throw new InvalidDataException();
                    value=OpenExternal((string)args[0]);break;
                case "app:escape":
                    if(args.Count!=0)throw new InvalidDataException();
                    value=true;BeginInvoke(new Action(()=>HandleKey(27,true)));break;
                default:throw new InvalidDataException();
            }
            Reply(id,true,value);
        }catch{if(id>0)Reply(id,false,null);}
    }
    void Reply(int id,bool ok,object value){
        if(!closing)browser.CoreWebView2.PostWebMessageAsJson(Program.Json.Serialize(new {type="reply",id=id,ok=ok,value=value}));
    }
    object AppControl(string operation,object data){
        if(operation=="app.fullscreen"){
            var input=data as Dictionary<string,object>;object enabled;
            if(input==null||input.Count!=1||!input.TryGetValue("enabled",out enabled)||!(enabled is bool))
                return new {status="failed",code="INVALID_ARGUMENT"};
            SetFullscreen((bool)enabled);return new {status="success"};
        }
        if(operation=="app.close"&&data==null){
            var timer=new System.Windows.Forms.Timer{Interval=250};
            timer.Tick+=delegate{timer.Stop();timer.Dispose();if(!closing)Close();};timer.Start();
            return new {status="success"};
        }
        return new {status="unsupported",code="UNSUPPORTED"};
    }
    void SetFullscreen(bool enabled){
        if(fullscreen==enabled)return;fullscreen=enabled;
        if(enabled){savedBounds=Bounds;savedState=WindowState;savedBorder=FormBorderStyle;WindowState=FormWindowState.Normal;FormBorderStyle=FormBorderStyle.None;Bounds=Screen.FromControl(this).Bounds;}
        else{FormBorderStyle=savedBorder;Bounds=savedBounds;WindowState=savedState;}
    }
    void HandleKey(uint key,bool down){
        if(!down)return;
        if(key==123){browser.CoreWebView2.OpenDevToolsWindow();return;}
        if(key!=27)return;
        string behavior=(string)settings["escapeBehavior"];
        if(behavior=="nothing")return;if(fullscreen&&behavior!="exit-only")SetFullscreen(false);
        else if(behavior=="exit-only"||behavior=="unfullscreen-or-exit")Close();
    }
    bool OpenExternal(string input){
        Uri uri;if(String.IsNullOrEmpty(input)||input.Length>2048||!Uri.TryCreate(input,UriKind.Absolute,out uri)||!String.IsNullOrEmpty(uri.UserInfo)||(uri.Scheme!="https"&&uri.Scheme!="http"))return false;
        try{Process.Start(new ProcessStartInfo(uri.AbsoluteUri){UseShellExecute=true});return true;}catch{return false;}
    }
    void VisibilityChanged(){if(ready&&!closing)browser.CoreWebView2.PostWebMessageAsJson(Program.Json.Serialize(new {type="event",channel="app:visibility",value=Visible&&WindowState!=FormWindowState.Minimized}));}
    void Fail(string code){if(closing)return;RevealWindow();MessageBox.Show(this,"播放器遇到错误："+code+"。", "播放器",MessageBoxButtons.OK,MessageBoxIcon.Error);Close();}
    void Stop(){
        if(closing)return;closing=true;startup.Dispose();revealFallback.Dispose();browser.Dispose();
    }
}
