using System.Text.Json;
using System.Collections.Concurrent;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace ArcherPlan.Desktop;

internal sealed class PortalConnector : IDisposable
{
    /// <summary>Portal origin with a trailing slash. <c>ARCHERPLAN_PORTAL_BASE</c> overrides it for the local simulator (dev/test only).</summary>
    public static readonly string PortalBase = ResolvePortalBase();
    public static readonly string PortalHost = new Uri(PortalBase).Host.ToLowerInvariant();
    private static readonly string CourseFinderUrl = PortalBase + "CourseFinder/index/53";
    private static readonly string CurriculumUrl = PortalBase + "StdCurriculumProgression/Index/27";
    internal static readonly string EnlistmentUrl = PortalBase + "Enlistment_V2/Index/2";

    private static string ResolvePortalBase()
    {
        var configured = Environment.GetEnvironmentVariable("ARCHERPLAN_PORTAL_BASE");
        if (!string.IsNullOrWhiteSpace(configured) && Uri.TryCreate(configured.Trim(), UriKind.Absolute, out var uri) && (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp))
            return uri.GetLeftPart(UriPartial.Authority) + "/";
        return "https://archershub.dlsu.edu.ph/";
    }
    private readonly Form _owner;
    private readonly Control _surface;
    private readonly CoreWebView2Environment _environment;
    private Panel? _host;
    private WebView2? _view;
    private Form? _signInWindow;
    private Label? _status;
    private bool _autoCloseAfterSignIn;
    private bool _connected;
    private bool _cookiesPersisted;
    private int _signInWatchVersion;
    private DateTimeOffset _lastEnlistmentAvailabilityRefresh = DateTimeOffset.MinValue;
    private readonly ConcurrentDictionary<string, TaskCompletionSource<JsonElement>> _pendingScripts = new();
    // All requests share one WebView2 surface. Serializing navigation, DOM
    // reads, and POST-backed scripts prevents a Course Finder refresh or the
    // 750 ms enlistment-window poll from interrupting status sync.
    private readonly SemaphoreSlim _portalOperationGate = new(1, 1);
    private string _accountId = "";
    private string _accountName = "";
    private string _profileName = "Default";

    public PortalConnector(Form owner, Control surface, CoreWebView2Environment environment)
    {
        _owner = owner;
        _surface = surface;
        _environment = environment;
    }

    public event Action<JsonElement>? SessionChanged;
    public bool IsConnected => _connected;
    public string AccountId => _accountId;
    public string AccountName => _accountName;
    public string ProfileName => _profileName;
    private string _userAgent = "";
    /// <summary>User agent of the portal WebView2 once it has been created (empty before).</summary>
    public string UserAgent => _userAgent;
    /// <summary>Cookie manager of the current portal profile (null until the WebView2 exists). Call on the UI thread.</summary>
    public CoreWebView2CookieManager? CookieManager => _view?.CoreWebView2?.CookieManager;

    /// <summary>Cookies the portal WebView2 holds for the portal origin. Creates the view if needed.</summary>
    public Task<IReadOnlyList<CoreWebView2Cookie>> GetPortalCookiesAsync() => OnUiThreadAsync<IReadOnlyList<CoreWebView2Cookie>>(async () =>
    {
        if (_view?.CoreWebView2 is null) await CreateIntegratedPortalAsync();
        var cookies = await _view!.CoreWebView2.CookieManager.GetCookiesAsync(PortalBase);
        return cookies.ToList();
    });

    private Task<T> OnUiThreadAsync<T>(Func<Task<T>> operation)
    {
        if (!_owner.IsHandleCreated || !_owner.InvokeRequired) return operation();
        var completion = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        _owner.BeginInvoke(new Action(async () =>
        {
            try { completion.TrySetResult(await operation()); }
            catch (Exception ex) { completion.TrySetException(ex); }
        }));
        return completion.Task;
    }

    private async Task<T> RunSerializedAsync<T>(Func<Task<T>> operation)
    {
        await _portalOperationGate.WaitAsync();
        try { return await operation(); }
        finally { _portalOperationGate.Release(); }
    }

    private async Task RunSerializedAsync(Func<Task> operation)
    {
        await _portalOperationGate.WaitAsync();
        try { await operation(); }
        finally { _portalOperationGate.Release(); }
    }

    public async Task InitializeAsync()
    {
        await EnsureViewAsync(CourseFinderUrl, false);
        JsonElement state = default;
        for (var attempt = 0; attempt < 4; attempt++)
        {
            if (attempt > 0) await Task.Delay(300);
            state = await ProbeSessionAsync(publish: false, allowDisconnect: true);
            if (state.TryGetProperty("connected", out var connected) && connected.ValueKind == JsonValueKind.True) break;
        }
        SessionChanged?.Invoke(state.ValueKind == JsonValueKind.Undefined ? Error("Archers Hub session is unavailable.", "signed-out") : state);
    }

    public async Task OpenAsync(string page = "coursefinder", bool autoCloseAfterSignIn = false)
    {
        var closeAfterAuthentication = autoCloseAfterSignIn;
        _autoCloseAfterSignIn = autoCloseAfterSignIn;
        var target = page switch { "curriculum" => CurriculumUrl, "enlistment" => EnlistmentUrl, _ => CourseFinderUrl };
        await EnsureViewAsync(target, true);
        if (closeAfterAuthentication && !_connected) StartSignInWatch();
        if (closeAfterAuthentication && _connected)
        {
            _autoCloseAfterSignIn = false;
            ClosePortal();
        }
    }

    public void ClosePortal()
    {
        if (_signInWindow is not null)
        {
            var window = _signInWindow;
            _signInWindow = null;
            if (_host is not null) window.Controls.Remove(_host);
            ReattachPortalHost();
            window.Close();
            window.Dispose();
            return;
        }
        if (_host is not null) _host.Visible = false;
    }

    public async Task SwitchAccountAsync()
    {
        await EnsureViewAsync(CourseFinderUrl, false);
        _view!.CoreWebView2.CookieManager.DeleteAllCookies();
        _connected = false; _cookiesPersisted = false; _accountId = ""; _accountName = "";
        SessionChanged?.Invoke(JsonSerializer.SerializeToElement(new { connected = false, status = "signed-out" }));
        _autoCloseAfterSignIn = true;
        await NavigateAsync(CourseFinderUrl);
        ShowPortal();
    }

    public async Task AddAccountAsync()
    {
        if (_signInWindow is not null) { _signInWindow.Activate(); return; }
        await RecreateForProfileAsync($"ArcherPlan_{Guid.NewGuid():N}");
        _autoCloseAfterSignIn = true;
        await NavigateAsync(CourseFinderUrl);
        ShowPortalInSeparateWindow();
        StartSignInWatch();
    }

    public async Task SelectAccountAsync(string profileName)
    {
        if (string.IsNullOrWhiteSpace(profileName)) profileName = "Default";
        if (!string.Equals(_profileName, profileName, StringComparison.Ordinal)) await RecreateForProfileAsync(profileName);
        await EnsureViewAsync(CourseFinderUrl, false);
        var state = await ProbeSessionAsync(publish: true, allowDisconnect: true);
        if (!state.TryGetProperty("connected", out var connected) || connected.ValueKind != JsonValueKind.True)
        {
            _autoCloseAfterSignIn = true;
            ShowPortal();
            StartSignInWatch();
        }
    }

    public async Task<JsonElement> GetSessionAsync()
    {
        await EnsureViewAsync(CourseFinderUrl, false);
        return await ProbeSessionAsync(publish: false, allowDisconnect: true);
    }

    public Task<JsonElement> SyncEnlistmentStatusAsync() => RunSerializedAsync(async () =>
    {
        await EnsureViewAsync(EnlistmentUrl, false);
        await ProbeSessionAsync(publish: false, allowDisconnect: false);
        if (!IsConnected) return Error("Sign in to Archers Hub from ArcherPlan, then retry.", "authentication-required");
        var accountIdJson = JsonSerializer.Serialize(_accountId);
        const string template = """
        (async()=>{
          try{
            const accountId=__ACCOUNT_ID__;
            const textOf=node=>String(node?.innerText||node?.textContent||'').replace(/\s+/g,' ').trim();
            const read=(node,keys)=>{if(!node||typeof node!=='object')return'';const wanted=new Set(keys.map(key=>String(key).toLowerCase()));for(const [key,value] of Object.entries(node)){if(wanted.has(String(key).toLowerCase())&&value!==undefined&&value!==null&&String(value).trim()!=='')return value;}return''};
            const valueFor=names=>{const wanted=new Set(names.map(name=>String(name).toLowerCase()));for(const node of document.querySelectorAll('input,select,[data-field]')){const keys=[node.id,node.name,node.getAttribute('data-field')].map(value=>String(value||'').toLowerCase());if(keys.some(key=>wanted.has(key))&&node.value!==undefined&&String(node.value).trim()!=='')return String(node.value).trim();}return''};
            const post=async(url,values={},timeoutMs=15000)=>{const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),timeoutMs);try{const response=await fetch(url,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8','X-Requested-With':'XMLHttpRequest'},body:new URLSearchParams(values).toString(),signal:controller.signal});const body=await response.text();if(!response.ok)throw new Error('Archers Hub returned '+response.status);try{return JSON.parse(body)}catch{throw new Error('Archers Hub returned a non-JSON response. Reconnect your account.')}}finally{clearTimeout(timer)}};
            const to24=value=>{const match=String(value||'').trim().match(/(\d{1,2}):?(\d{2})?\s*(AM|PM)?/i);if(!match)return'';let hour=Number(match[1]);const minute=Number(match[2]||0);if(match[3]){hour%=12;if(match[3].toUpperCase()==='PM')hour+=12;}return String(hour).padStart(2,'0')+':'+String(minute).padStart(2,'0')};
            const dayMap={MON:'Mon',MONDAY:'Mon',TUE:'Tue',TUESDAY:'Tue',WED:'Wed',WEDNESDAY:'Wed',THU:'Thu',THURSDAY:'Thu',FRI:'Fri',FRIDAY:'Fri',SAT:'Sat',SATURDAY:'Sat',SUN:'Sun',SUNDAY:'Sun'};
             const parseMeetings=raw=>{if(Array.isArray(raw))return raw.map(item=>({day:dayMap[String(read(item,['day','DAY','Day'])||'').toUpperCase()]||String(read(item,['day','DAY','Day'])||''),start:to24(read(item,['start','START','TIME_FROM','TIMEFROM'])),end:to24(read(item,['end','END','TIME_TO','TIMETO'])),room:String(read(item,['room','ROOM','location','LOCATION','mode','MODE'])||'')})).filter(item=>item.day&&item.start&&item.end);const text=String(raw||'');const output=[];const re=/\[\s*([A-Z]+)\s*-\s*(\d{1,2}:?\d{2}\s*(?:AM|PM)?)\s*-\s*(\d{1,2}:?\d{2}\s*(?:AM|PM)?)\s*[-:]\s*([^\]]*?)\s*\]/gi;let match;while((match=re.exec(text)))output.push({day:dayMap[match[1].toUpperCase()]||match[1],start:to24(match[2]),end:to24(match[3]),room:String(match[4]).replace(/^Room\s*-\s*/i,'').trim()});return output};
             const normalize=item=>{if(!item||typeof item!=='object'||Array.isArray(item))return null;const courseCreationId=String(read(item,['COURSE_CREATION_ID','COURSE_CREATIONID','COURSE_CREATION_NO','COURSE_CREATION_NUMBER','courseCreationId','COURSE_ID','COURSEID','courseId'])||'').trim();const sectionCreationId=String(read(item,['SECTION_CREATION_ID','SECTION_CREATIONID','SECTION_CREATION_NO','sectionCreationId','SECTION_ID','SECTIONID','sectionId'])||'').trim();const code=String(read(item,['COURSE_CODE','COURSECODE','SUBJECT_CODE','SUBJECTCODE','COURSE_NO','code','CODE'])||'').trim();const section=String(read(item,['SECTION_NAME','SECTION','SECTION_CODE','SECTIONNO','section','SECTIONNAME'])||'').trim();const name=String(read(item,['COURSE_NAME','SUBJECT_NAME','COURSE_TITLE','courseName','name','NAME'])||'').trim();if((!courseCreationId||!sectionCreationId)&&(!code||!section))return null;if(!code&&!name)return null;const rawMeetings=read(item,['MEETINGS','meetings','SCHEDULE_LIST','ScheduleList','CLASS_SCHEDULE','classSchedule']);const meetings=parseMeetings(rawMeetings||read(item,['SCHEDULE','SCHEDULES','SCHEDULE_DISPLAY','SCHEDULE_TEXT','schedule','scheduleText']));const professor=String(read(item,['MAIN_TEACHER','TEACHER_NAME','TEACHER','PROFESSOR','INSTRUCTOR','FACULTY_NAME','professor'])||'Faculty TBA').trim();const room=String(read(item,['ROOM','room','LOCATION','location','VENUE','mode'])||meetings.map(meeting=>meeting.room).filter(Boolean).join(' / ')||'TBA').trim();const modality=/online/i.test(room)||meetings.some(meeting=>/online/i.test(meeting.room))?'Online':'F2F';return{id:(courseCreationId&&sectionCreationId?courseCreationId+'-'+sectionCreationId:(code+'-'+section).replace(/\s+/g,'-')),code,name,section,professor,credits:Number(read(item,['CREDITS','credits','UNITS','units'])||3),courseCreationId,sectionCreationId,days:[...new Set(meetings.map(meeting=>meeting.day).filter(Boolean))],start:meetings[0]?.start||to24(read(item,['TIME_FROM','TIMEFROM','START']))||'08:00',end:meetings[0]?.end||to24(read(item,['TIME_TO','TIMETO','END']))||'09:30',room,modality,meetings};};
            const approvalFields={academicSessionId:valueFor(['academicSessionId','ACADEMIC_SESSION_ID','hdnAcademicSessionId']),enrollmentSemesterId:valueFor(['enrollmentSemesterId','ENROLLMENT_SEMESTER_ID','hdnEnrollmentSemesterId']),studyLevelId:valueFor(['studyLevelId','STUDY_LEVEL_ID','hdnStudyLevelId']),campusNo:valueFor(['campusNo','CAMPUSNO','hdnCampusNo'])};
            const findValue=(node,patterns)=>{if(!node||typeof node!=='object')return'';for(const [key,value] of Object.entries(node)){if(patterns.some(pattern=>pattern.test(key))&&value!==null&&typeof value!=='object'&&String(value).trim()!=='')return String(value).trim();const nested=findValue(value,patterns);if(nested)return nested;}return''};
            if(Object.values(approvalFields).some(value=>!value)){try{const config=await post('/Enlistment_V2/GetAllDropDown/',{});if(!approvalFields.academicSessionId)approvalFields.academicSessionId=findValue(config,[/academic.*session/i]);if(!approvalFields.enrollmentSemesterId)approvalFields.enrollmentSemesterId=findValue(config,[/enrollment.*semester/i]);if(!approvalFields.studyLevelId)approvalFields.studyLevelId=findValue(config,[/study.*level/i]);if(!approvalFields.campusNo)approvalFields.campusNo=findValue(config,[/^campus(no|_?id)?$/i]);}catch{}}
            let approval=null;let report=null;let approvalError='';let reportError='';
            const reportFields={startdate:valueFor(['startdate','startDate','reportStartDate'])||'01/01/2000',enddate:valueFor(['enddate','endDate','reportEndDate'])||'12/31/2099',academicSessionId:approvalFields.academicSessionId||'',logo:'0'};
            const approvalTask=Object.values(approvalFields).some(Boolean)?post('/Enlistment_V2/GetEnlistmentApprovalStatus/',approvalFields).catch(error=>{approvalError=String(error?.message||error);return null}):Promise.resolve(null);
            const reportTask=post('/Enlistment/GetEnlistmentReportData/',reportFields).catch(error=>{reportError=String(error?.message||error);return null});
            [approval,report]=await Promise.all([approvalTask,reportTask]);
            const upper=value=>String(value||'').trim().toUpperCase();
            const stepNumberOf=node=>{if(!node)return'';const values=[node.id,node.getAttribute('data-step'),node.getAttribute('data-step-number'),node.getAttribute('data-step-panel')].map(upper);return values.find(value=>value==='STEP2'||value==='2'||value.includes('STEP2'))?'STEP2':values.find(value=>value==='STEP3'||value==='3'||value.includes('STEP3'))?'STEP3':''};
            const hasStepAncestor=(node,number)=>{for(let current=node;current&&current!==document.documentElement;current=current.parentElement){const value=stepNumberOf(current);if(value===`STEP${number}`||value===String(number))return true;}return false};
            const isStep2Row=row=>hasStepAncestor(row,2);
            const step3TabSelector='a[href="#STEP3"],[role="tab"][href="#STEP3"],[role="tab"][aria-controls="STEP3"],[data-target="#STEP3"],[data-bs-target="#STEP3"]';
            const step3Tab=[...document.querySelectorAll(step3TabSelector+',a,[role="tab"],button')].find(node=>{const targets=[node.getAttribute('href'),node.getAttribute('aria-controls'),node.getAttribute('data-target'),node.getAttribute('data-bs-target')].map(upper);return targets.includes('#STEP3')||targets.includes('STEP3')||upper(node.id)==='STEP3TAB'||/^(STEP\s*)?3\b/.test(upper(textOf(node)));});
            const step3Candidates=()=>[...document.querySelectorAll('[id],[data-step],[data-step-number],[data-step-panel]')].filter(node=>{const value=stepNumberOf(node);return value==='STEP3'||value==='3';}).filter(node=>node!==step3Tab&&!['A','BUTTON'].includes(node.tagName)&&node.getAttribute('role')!=='tab');
            const rowNodes=root=>root?[...root.querySelectorAll('tr,[data-course-creation-id],[data-course-id],[data-section-creation-id]')]:[];
            const step3Panel=()=>{const candidates=step3Candidates();return candidates.sort((left,right)=>rowNodes(right).length-rowNodes(left).length)[0]||null;};
            const step3IsActive=()=>!!(step3Tab&&(step3Tab.classList.contains('active')||step3Tab.getAttribute('aria-selected')==='true'||step3Tab.parentElement?.classList.contains('active')));
            if(step3Tab&&!step3IsActive()){step3Tab.click();await new Promise(resolve=>setTimeout(resolve,500));}
            const rawItems=[];let collectionSeen=false;const sourceCounts={approval:0,report:0,dom:0,review:0};const visit=(node,key='',source='unknown')=>{if(Array.isArray(node)){if(/course|section|selection|enlist|data|result|list|item|row|report/i.test(key))collectionSeen=true;node.forEach(child=>visit(child,key,source));return;}if(!node||typeof node!=='object')return;const candidate=normalize(node);if(candidate){rawItems.push(candidate);if(sourceCounts[source]!==undefined)sourceCounts[source]+=1;}Object.entries(node).forEach(([childKey,child])=>visit(child,childKey,source));};visit(approval,'approval','approval');visit(report,'report','report');
             const descendants=(row,tag)=>[...row.querySelectorAll(tag)];
             const firstField=(row,predicate)=>descendants(row,'input,select,[data-course-creation-id],[data-section-creation-id]').find(predicate)||null;
             const fieldValue=(field,attributes)=>String(attributes.map(attribute=>field?.getAttribute(attribute)||'').find(Boolean)||field?.value||'').trim();
             const courseField=row=>firstField(row,node=>/coursecreation|course[_-]?id/i.test(`${node.id||''} ${node.name||''} ${node.getAttribute('data-course-creation-id')||''}`));
             const sectionField=row=>firstField(row,node=>node.tagName==='SELECT'&&/section/i.test(`${node.id||''} ${node.name||''} ${node.getAttribute('data-section-creation-id')||''}`));
             const rowFields=row=>{const table=row?.closest('table');const headers=table?[...table.querySelectorAll('thead tr:last-child > th,thead tr:last-child > td')].map(textOf):[];const cells=[...(row?.children||[])].map(textOf);const byHeader=patterns=>{const index=headers.findIndex(header=>patterns.some(pattern=>pattern.test(header)));return index>=0?cells[index]||'':''};const raw=textOf(row);return{code:String(row?.getAttribute('data-course-code')||byHeader([/course\s*code/i,/subject\s*code/i])||((raw.match(/\b[A-Z]{2,8}(?:\d{1,4})?\b/)||[])[0]||'')).trim(),name:String(row?.getAttribute('data-course-name')||byHeader([/course\s*name/i,/subject\s*name/i])||'').trim(),courseType:String(byHeader([/course\s*type/i])||'').trim(),credits:String(byHeader([/credits?|units?/i])||'').trim(),section:String(row?.getAttribute('data-section')||byHeader([/section/i])||'').trim(),schedule:String(row?.getAttribute('data-schedule')||byHeader([/class\s*schedule/i,/schedule/i])||'').trim(),professor:String(row?.getAttribute('data-professor')||byHeader([/teacher|professor|instructor/i])||'').trim()};};
             const domItems=[...document.querySelectorAll('tr,[data-course-creation-id],[data-course-id],[data-section-creation-id]')].filter(row=>!isStep2Row(row)).map(row=>{const hidden=courseField(row);const select=sectionField(row);const courseCreationId=fieldValue(hidden,['data-course-creation-id'])||String(row.getAttribute('data-course-creation-id')||row.getAttribute('data-course-id')||'').trim();const sectionCreationId=fieldValue(select,['data-section-creation-id'])||String(row.getAttribute('data-section-creation-id')||'').trim();const raw=textOf(row);const code=String(row.getAttribute('data-course-code')||((raw.match(/\b[A-Z]{2,8}\d{0,4}\b/)||[])[0]||'')).trim();const section=String(row.getAttribute('data-section')||select?.selectedOptions?.[0]?.textContent||'').trim();const checkbox=row.querySelector('input[type="checkbox"]');const selected=checkbox?checkbox.checked:/selected|enlisted|registered|saved|review/i.test(row.className+' '+row.getAttribute('data-status')+' '+raw);return selected&&courseCreationId&&(sectionCreationId||(code&&section))?normalize({courseCreationId,sectionCreationId,code,name:raw,section,professor:row.getAttribute('data-professor')||'',schedule:row.getAttribute('data-schedule')||''}):null}).filter(Boolean);sourceCounts.dom=domItems.length;rawItems.push(...domItems);
              const reviewRows=()=>{const root=step3Panel();const scoped=rowNodes(root).filter(row=>!isStep2Row(row)&&!row.querySelector('th'));if(scoped.length)return[...new Set(scoped)];return[...new Set([...document.querySelectorAll('tr,[data-course-creation-id],[data-course-id],[data-section-creation-id]')].filter(row=>!isStep2Row(row)&&!row.closest('nav')&&!row.querySelector('th')))].filter(row=>/course|section|registered|enlistment|saved|pending/i.test(textOf(row)));};
            // Step 3 appends the registered-course rows asynchronously. Waiting for
            // the first row was the reason a six-class status could arrive as two.
            const reviewDeadline=Date.now()+10000;let reviewCount=0;let reviewChangedAt=Date.now();while(Date.now()<reviewDeadline){const count=reviewRows().length;if(count!==reviewCount){reviewCount=count;reviewChangedAt=Date.now();}if(count>0&&Date.now()-reviewChangedAt>=500)break;if(count===0&&step3Panel()&&/no registered|no enlistment|empty|not available/i.test(textOf(step3Panel())))break;await new Promise(resolve=>setTimeout(resolve,100));}
             const reviewItems=reviewRows().map(row=>{const hidden=courseField(row);const select=sectionField(row);const fields=rowFields(row);const courseCreationId=fieldValue(hidden,['data-course-creation-id'])||String(row.getAttribute('data-course-creation-id')||row.getAttribute('data-course-id')||'').trim();const sectionCreationId=fieldValue(select,['data-section-creation-id'])||String(row.getAttribute('data-section-creation-id')||'').trim();const code=fields.code;const section=fields.section||((textOf(row).match(/\b[A-Z]{1,3}\d{1,3}[A-Z]{0,2}\b/)||[])[0]||'');return(courseCreationId||code)&&(sectionCreationId||(code&&section))?normalize({courseCreationId,sectionCreationId,code,name:fields.name||code,section,credits:fields.credits,professor:fields.professor,schedule:fields.schedule}):null}).filter(Boolean);sourceCounts.review=reviewItems.length;rawItems.push(...reviewItems);
             const identityKey=item=>{const code=String(item?.code||'').replace(/[^a-z0-9]/gi,'').toUpperCase();const section=String((String(item?.section||'').match(/\b[A-Z]{1,3}\d{1,3}[A-Z]{0,2}\b/i)||[])[0]||item?.section||'').replace(/[^a-z0-9]/gi,'').toUpperCase();return code&&section?'code:'+code+'|section:'+section:'id:'+String(item?.courseCreationId||'')+'|section:'+String(item?.sectionCreationId||'')};
             const unique=[...new Map(rawItems.map(item=>[identityKey(item),item])).values()];
             const reviewPanel=step3Panel();const authoritative=sourceCounts.review>0||(sourceCounts.approval>0&&!approvalError&&sourceCounts.dom===0);const diagnostics={url:location.href,step3Tab:!!step3Tab,step3Panel:!!reviewPanel,reviewRows:reviewRows().length,reviewItems:reviewItems.length,approvalError,reportError};if(!unique.length&&approvalError&&reportError&&!reviewPanel)return{ok:false,status:'status-not-readable',message:'Archers Hub status endpoints and the rendered Step 3 review were not readable. '+approvalError,items:[],complete:false,sourceCounts,diagnostics,accountId};return{ok:true,status:'synced',source:'direct:/Enlistment_V2/GetEnlistmentApprovalStatus + /Enlistment/GetEnlistmentReportData + rendered status',complete:collectionSeen||unique.length>0||!!reviewPanel,authoritative,items:unique,sourceCounts,diagnostics,accountId,approvalAvailable:!!approval,message:unique.length?'Saved enlistment classes loaded from Archers Hub.':'No saved enlistment classes were exposed by Archers Hub.'};
          }catch(error){return{ok:false,status:'request-failed',message:String(error?.message||error),items:[],complete:false}}
        })()
        """;
        return await ExecuteJsonAsync(template.Replace("__ACCOUNT_ID__", accountIdJson, StringComparison.Ordinal), 50000);
    });

    public Task<JsonElement> SyncCurriculumAsync() => RunSerializedAsync(async () =>
    {
        await EnsureSessionReadyAsync();
        if (!IsConnected) return Error("Sign in to Archers Hub from ArcherPlan, then retry.", "authentication-required");
        var accountIdJson = JsonSerializer.Serialize(_accountId);
        const string template = """
        (async () => {
          try {
            const studentId = document.querySelector('#hdnStudentId')?.value || document.querySelector('#hdnStudId')?.value || __ACCOUNT_ID__ || (document.body.innerText.match(/\b\d{7,9}\b/) || [])[0] || '';
            const response = await fetch('/StdCurriculumProgression/GetExamModelData/', {method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8','X-Requested-With':'XMLHttpRequest'},body:new URLSearchParams({studnetid:studentId}).toString()});
            const data = await response.json();
            const groups = [['CoreCourseData','core'],['Elective','elective'],['GobaleElective','global-elective'],['AdditionlaDetails','additional']];
            const courses=[];
            for(const [key,category] of groups) for(const item of (data[key]||[])) {
              const passed=Number(item.VALUE_ID)===1||Number(item.IS_CREDITED_SUB)===1||Number(item.IS_EXEMPTION_SUB)===1||Number(item.EQUIVALENCE_RESULT_STATUS)===1;
              const failed=Number(item.VALUE_ID)===2; const registered=Number(item.IS_REGISTERED)===1;
              const status=passed?'passed':failed?'failed':registered?'registered':'not-taken';
              const prerequisiteText=String(item.PREREQUISITE||item.PRE_REQUISITE||item.PREREQUISITES||item.PRE_REQUISITE_COURSE||item.PREREQUISITE_COURSE||'');
              const prerequisites=[...new Set((prerequisiteText.toUpperCase().match(/\b(?:[A-Z]{2,6}\d{1,4}|[A-Z]{6,8}|[A-Z]{2,5}-[A-Z]{2,5})\b/g)||[]))];
              courses.push({code:String(item.COURSE_CODE||'').trim(),name:String(item.COURSE_NAME||'').trim(),category,credits:Number(item.CREDITS||0),status,eligible:status==='failed'||status==='not-taken',grade:String(item.GRADE_NAME??''),trimester:String(item.SEMESTER_NAME||''),prerequisites,prerequisiteText});
            }
            const currentTermUnits=courses.filter(item=>item.status==='registered').reduce((sum,item)=>sum+Number(item.credits||0),0);
            const completedTerms=new Set(courses.filter(item=>item.status==='passed'&&item.trimester).map(item=>item.trimester)).size;
            return {ok:true,source:'direct:/StdCurriculumProgression/GetExamModelData',courses,summary:{required:Number(data.StudentCreadits?.[0]?.TOTAL_CREDITS||0),earned:Number(data.StudentCreadits?.[0]?.CUMULATIVE_EARN_CREDIT||0),currentTermUnits,completedTerms}};
          } catch(error){return {ok:false,status:'request-failed',message:String(error?.message||error)};}
        })()
        """;
        var script = template.Replace("__ACCOUNT_ID__", accountIdJson, StringComparison.Ordinal);
        return await ExecuteJsonAsync(script, 45000);
    });

    public Task<JsonElement> SearchCoursesAsync(string query, IReadOnlyCollection<string> eligibleCodes, string selectedCourseCreationId = "", bool loadMatchingDetails = false) => RunSerializedAsync(async () =>
    {
        await EnsureSessionReadyAsync();
        if (!IsConnected) return Error("Sign in to Archers Hub from ArcherPlan, then retry.", "authentication-required");
        var queryJson = JsonSerializer.Serialize(query ?? "");
        var eligibleJson = JsonSerializer.Serialize(eligibleCodes);
        var selectedIdJson = JsonSerializer.Serialize(selectedCourseCreationId ?? "");
        var loadMatchingDetailsJson = JsonSerializer.Serialize(loadMatchingDetails);
        var script = $$$"""
        (async()=>{
          try{
            const rawQuery={{{queryJson}}}.trim().toLowerCase(); const searchParts=rawQuery.split(/\s+/).filter(Boolean); const sectionQuery=searchParts.length>1&&/^[a-z]{1,3}\d{1,3}[a-z]{0,2}$/.test(searchParts.at(-1))?searchParts.pop():''; const query=searchParts.join(' '); const selectedId={{{selectedIdJson}}}.trim(); const loadMatchingDetails={{{loadMatchingDetailsJson}}}; const eligible=new Set({{{eligibleJson}}}.map(x=>String(x).trim().toUpperCase()).filter(Boolean));
            const post=async(url,values={},timeoutMs=12000)=>{const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),timeoutMs);try{const response=await fetch(url,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8','X-Requested-With':'XMLHttpRequest'},body:new URLSearchParams(values).toString(),signal:controller.signal});const text=await response.text();if(!response.ok)throw new Error('Archers Hub returned '+response.status);try{return JSON.parse(text)}catch{throw new Error('Archers Hub returned a sign-in page. Reconnect your account.')}}finally{clearTimeout(timer)}};
            const pickArray=(object,keys)=>{if(Array.isArray(object))return object;for(const key of keys)if(Array.isArray(object?.[key]))return object[key];return[]};
             const cache=window.__archerplanCourseCache ||= {key:'',dropdowns:null,courses:null,normalized:null,details:{}};
             const dropdowns=cache.dropdowns || (cache.dropdowns=await post('/CourseFinder/GetAllDropDownList/'));
            const campuses=pickArray(dropdowns,['CampusDrp','CampusList','Campus']); const sessions=pickArray(dropdowns,['SessionDrp','AcademicSessionDrp','SessionList']);
            const campus=campuses.find(x=>Number(x.IS_STUDENT_CAMPUS)===1)||campuses.find(x=>/Manila/i.test(x.CAMPUSNAME||x.CAMPUS_NAME||''))||campuses[0];
            const current=sessions.find(x=>Number(x.IS_CURRENT_SESSION)===1); const ordered=[...sessions].sort((a,b)=>Number(a.ACADEMIC_SESSION_ID||0)-Number(b.ACADEMIC_SESSION_ID||0));
            const session=(current&&ordered.find(x=>Number(x.ACADEMIC_SESSION_ID)>=Number(current.ACADEMIC_SESSION_ID)))||current||ordered.at(-1)||ordered[0];
            if(!campus||!session)return {ok:false,status:'configuration-unavailable',message:'Campus or incoming academic session is unavailable.'};
             const campusId=campus.CAMPUSNO??campus.CAMPUS_NO??campus.ID; const sessionId=session.ACADEMIC_SESSION_ID??session.ID; const cacheKey=String(campusId)+'|'+String(sessionId); if(cache.key!==cacheKey){cache.key=cacheKey;cache.courses=null;cache.normalized=null;cache.details={};}
             const courseRows=cache.courses || (cache.courses=pickArray(await post('/CourseFinder/GetCourseList/',{Campusno:campusId,AcademicSession:sessionId}),['CourseDrp','CourseList','Courses','Data']));
             const normalized=cache.normalized || (cache.normalized=courseRows.map(item=>{const label=String(item.COURSE_NAME||item.COURSE_FULL_NAME||item.TEXT||'');const split=label.indexOf(' - ');const explicitCode=String(item.COURSE_CODE||item.CODE||'').trim();return {...item,code:(explicitCode||(split>=0?label.slice(0,split):label)).trim(),name:(split>=0?label.slice(split+3):String(item.SUBJECT_NAME||label)).trim(),courseCreationId:item.COURSE_CREATION_ID??item.COURSE_CREATIONID??item.COURSE_CREATION_NO??item.COURSE_ID??item.VALUE??item.ID}}).filter(item=>item.code));
            const rank=item=>{const code=item.code.toLowerCase(),name=item.name.toLowerCase();if(code===query)return 0;if(code.startsWith(query))return 1;if(code.includes(query))return 2;if(name.startsWith(query))return 3;return 4};
            const matched=normalized.filter(item=>!query||item.code.toLowerCase().includes(query)||item.name.toLowerCase().includes(query)).sort((a,b)=>rank(a)-rank(b)||a.code.localeCompare(b.code));
            const suggestions=matched.slice(0,8).map(item=>({code:item.code,name:item.name,courseCreationId:String(item.courseCreationId||'')})); const exactMatches=matched.filter(item=>item.code.toLowerCase()===query); const selectedCourses=selectedId?matched.filter(item=>String(item.courseCreationId)===selectedId):(query?(exactMatches.length?exactMatches:matched):normalized);
            const detailCandidates=selectedId?selectedCourses:(loadMatchingDetails&&query?matched.slice(0,180):(query?(exactMatches.length?exactMatches:[]):[])); const detailLimited=loadMatchingDetails&&query&&matched.length>detailCandidates.length; const to24=value=>{const m=String(value).trim().match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);if(!m)return'08:00';let h=Number(m[1])%12;if(m[3].toUpperCase()==='PM')h+=12;return String(h).padStart(2,'0')+':'+m[2]};
             const dayMap={MONDAY:'Mon',TUESDAY:'Tue',WEDNESDAY:'Wed',THURSDAY:'Thu',FRIDAY:'Fri',SATURDAY:'Sat',SUNDAY:'Sun'}; const offerings=[];let detailErrors=0;
             const detailResults=[];let detailCursor=0;const loadDetailWorker=async()=>{while(detailCursor<detailCandidates.length){const course=detailCandidates[detailCursor++];try{const detailKey=String(course.courseCreationId||course.code);const response=cache.details[detailKey] || (cache.details[detailKey]=await post('/CourseFinder/GetCFData/',{Campusno:campusId,AcademicSession:sessionId,Courseid:course.courseCreationId}));detailResults.push({course,rows:pickArray(response,['CFData','CourseFinderData','CourseSectionData','Data','Result'])});}catch{detailErrors+=1;} } }; await Promise.all(Array.from({length:Math.min(8,detailCandidates.length)},()=>loadDetailWorker()));
             for(const detail of detailResults){const course=detail.course;const rows=detail.rows;
              for(const row of rows){const sectionName=String(row.SECTION_NAME||row.SECTION||row.SECTION_CODE||'');const normalizedSection=sectionName.replace(/\s+/g,'').toLowerCase();const wantedSection=sectionQuery.replace(/\s+/g,'');if(sectionQuery&&normalizedSection!==wantedSection&&!normalizedSection.startsWith(wantedSection))continue;const schedule=String(row.SCHEDULE||row.SCHEDULES||row.SCHEDULE_DISPLAY||'');const meetings=[];const re=/\[\s*([A-Z]+)\s*-\s*(\d{1,2}:\d{2}\s*(?:AM|PM))\s*-\s*(\d{1,2}:\d{2}\s*(?:AM|PM))\s*:\s*([^\]]+)\]/gi;let match;while((match=re.exec(schedule)))meetings.push({day:dayMap[match[1].toUpperCase()]||match[1],start:to24(match[2]),end:to24(match[3]),room:match[4].replace(/^Room\s*-\s*/i,'').trim()});
                const allOnline=meetings.length>0&&meetings.every(x=>/online/i.test(x.room));const someOnline=meetings.some(x=>/online/i.test(x.room));const capacity=Number(row.CAPACITY??row.ENROLL_CAP??row.ENROLL_CAPACITY??0);const enlisted=Number(row.ENLISTED??row.ENROLLED??0);const courseCreationId=String(row.COURSE_CREATION_ID??row.COURSE_CREATIONID??row.COURSE_CREATION_NO??row.COURSE_ID??course.courseCreationId??'');const sectionCreationId=String(row.SECTION_CREATION_ID??row.SECTION_CREATIONID??row.SECTION_CREATION_NO??row.SECTION_ID??row.SECTION_NO??'');
                offerings.push({id:[courseCreationId,sectionCreationId,row.BATCH_CREATION_ID||''].join('-'),code:course.code,name:course.name,courseCreationId,sectionCreationId,batchCreationId:String(row.BATCH_CREATION_ID||''),section:String(row.SECTION_NAME||row.SECTION||''),professor:String(row.MAIN_TEACHER||row.TEACHER_NAME||row.TEACHER||'Faculty TBA'),credits:Number(row.CREDITS||3),subjectType:String(row.SUBJECT_TYPE||row.COURSE_TYPE||''),schedule,meetings,days:[...new Set(meetings.map(x=>x.day))],start:meetings[0]?.start||'08:00',end:meetings[0]?.end||'09:30',room:meetings.map(x=>x.room).join(' / '),modality:allOnline?'Online':someOnline?'Hybrid':'F2F',capacity,enlisted,slots:Math.max(0,capacity-enlisted),remark:String(row.SECTION_REMARK||row.REMARK||''),startDate:String(row.START_DATE||''),endDate:String(row.END_DATE||'')});
              }
            }
            // Compatibility marker retained for the normalized directory: courses=normalized; }).filter(item=>item.code);
            const courses=(query?matched:normalized).map(item=>({code:item.code,name:item.name,courseCreationId:String(item.courseCreationId||'')})); return {ok:true,live:true,source:'direct:/CourseFinder/GetCourseList + /CourseFinder/GetCFData',campus:{id:campusId,name:campus.CAMPUSNAME||campus.CAMPUS_NAME},term:{id:sessionId,name:session.ACADEMIC_SESSION_NAME||session.SESSION_NAME},query:rawQuery,sectionQuery,totalEligible:normalized.length,courseCount:detailCandidates.length,detailLimited,detailErrors,courses,suggestions,offerings};
          }catch(error){return {ok:false,status:'request-failed',message:String(error?.message||error)}}
        })()
        """;
        return await ExecuteJsonAsync(script, 60000);
    });

    public Task<JsonElement> GetEnlistmentAvailabilityAsync(bool openEnlistment = false) => RunSerializedAsync(async () =>
    {
        if (_view is null) await EnsureViewAsync(CourseFinderUrl, false);
        if (!_connected) await ProbeSessionAsync(publish: false, allowDisconnect: true);
        if (!IsConnected) return JsonSerializer.SerializeToElement(new { available = false, connected = false, source = "DLSU Archers Hub", status = "authentication-required", message = "Sign in required", timezone = "Asia/Manila" });
        if (!openEnlistment && !string.Equals(_view?.Source?.AbsoluteUri, EnlistmentUrl, StringComparison.OrdinalIgnoreCase))
            return JsonSerializer.SerializeToElement(new { available = false, connected = true, source = "ArcherPlan countdown", status = "countdown", message = "Waiting for the enlistment countdown before opening Archers Hub Enlistment.", timezone = "Asia/Manila", controls = new { save = false, confirm = false, selectable = false } });
        await EnsureViewAsync(EnlistmentUrl, false);
        const string script = """
        (async()=>{const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));const read=()=>{const text=document.body?.innerText||'';const unavailable=/Enlistment Activity is currently not available|enlistment period (?:is )?(?:closed|not available)|not yet available/i.test(text);const save=document.querySelector('#btnEnlistment');const confirm=document.querySelector('#btnConfirmEnlistment');const rows=[...document.querySelectorAll('tr')].filter(row=>row.querySelector('input[type="checkbox"]')&&row.querySelector('select[name="ddlSection" i],select[id*="Section" i],select[name*="Section" i]'));const selectable=rows.length>0||!!document.querySelector('input[id^="hdnCourseCreationId" i],input[id^="hdnRestudyCourseCreationId" i],input[name*="CourseCreation" i]');const enabled=!!((save&&!save.disabled)||selectable);return{unavailable,save,confirm,selectable,enabled,rows:rows.length,textReady:!!text.trim()};};let state=read();const deadline=Date.now()+5000;while(!state.unavailable&&!state.enabled&&Date.now()<deadline){await wait(100);state=read();}return{available:!state.unavailable&&state.enabled,connected:true,source:'direct:Enlistment_V2/Index/2',status:!state.unavailable&&state.enabled?'window-open':'window-closed',message:!state.unavailable&&state.enabled?'Your Archers Hub enlistment window is active.':'Waiting for your Archers Hub enlistment window.',detected:true,timezone:'Asia/Manila',controls:{save:!!state.save,confirm:!!state.confirm,selectable:state.selectable,rows:state.rows}}})()
        """;
        var result = await ExecuteJsonAsync(script, 15000);
        var unavailable = !result.TryGetProperty("available", out var available) || available.ValueKind != JsonValueKind.True;
        // A page loaded before the window opened can keep its closed-state DOM.
        // Refresh only the stale closed page, and rate-limit the refresh so the
        // availability poll never fights the WebView2 navigation queue.
        if (openEnlistment && unavailable && DateTimeOffset.UtcNow - _lastEnlistmentAvailabilityRefresh > TimeSpan.FromSeconds(8))
        {
            _lastEnlistmentAvailabilityRefresh = DateTimeOffset.UtcNow;
            await NavigateAsync(EnlistmentUrl);
            result = await ExecuteJsonAsync(script, 15000);
        }
        return result;
    });

    public Task<JsonElement> SubmitPlanAsync(JsonElement plan, bool reconcile = false, JsonElement? knownSavedKeys = null) => RunSerializedAsync(async () =>
    {
        await EnsureViewAsync(EnlistmentUrl, false);
        await ProbeSessionAsync(publish: false, allowDisconnect: false);
        if (!IsConnected) return Error("Sign in to Archers Hub from ArcherPlan, then retry.", "authentication-required");
        var planJson = plan.GetRawText();
        var savedKeysJson = knownSavedKeys?.GetRawText() ?? "[]";
        const string template = """
        (async()=>{
          const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
          const textOf=selector=>[...document.querySelectorAll(selector)].map(node=>String(node.innerText||node.textContent||'').replace(/\s+/g,' ').trim()).filter(Boolean).join(' | ');
          try{
            const plan=__PLAN__; const reconcile=__RECONCILE__; const knownSaved=new Set(__KNOWN_SAVED__);
            if(!Array.isArray(plan)||!plan.length)return{ok:false,status:'empty-plan',message:'The incoming-term plan has no classes.'};
            if(/Enlistment Activity is currently not available|enlistment period (?:is )?(?:closed|not available)|not yet available/i.test(document.body?.innerText||''))return{ok:false,status:'window-closed',message:'The Archers Hub enlistment activity is currently unavailable.'};
            const courseHiddenSelector='input[id^="hdnCourseCreationId" i],input[id^="hdnRestudyCourseCreationId" i],input[name*="CourseCreation" i],input[name*="course_creation" i],input[id*="course_creation" i],input[data-course-creation-id]';
            const sectionSelector='select[name="ddlSection" i],select[id^="ddlSection" i],select[name*="Section" i],select[id*="Section" i],select[data-section-creation-id]';
            const step2TabSelector='a[href="#STEP2" i],[role="tab"][href="#STEP2" i],[role="tab"][aria-controls="STEP2" i],[data-target="#STEP2" i],[data-bs-target="#STEP2" i]';
            const step2PanelSelector='[id="STEP2" i],[data-step="2" i],[data-step-panel="2" i]';
            const normalizeToken=value=>String(value||'').replace(/[^a-z0-9]/gi,'').toUpperCase();
            const courseIdOf=row=>String(row?.querySelector(courseHiddenSelector)?.value||row?.getAttribute('data-course-creation-id')||row?.querySelector('[data-course-creation-id]')?.getAttribute('data-course-creation-id')||'').trim();
            const sectionOf=row=>row?.querySelector(sectionSelector);
            const codeOf=row=>String(row?.getAttribute('data-course-code')||((String(row?.innerText||row?.textContent||'').match(/\b[A-Z]{2,8}\d{0,4}\b/)||[])[0]||'')).trim();
            const sectionToken=value=>normalizeToken((String(value||'').match(/\b[A-Z]{1,3}\d{1,3}[A-Z]?\b/i)||[])[0]||value);
            const savedIdentity=(row,sectionValue)=>{const code=normalizeToken(codeOf(row));const rawSection=typeof sectionValue==='string'?sectionValue:sectionValue?.value||sectionValue?.selectedOptions?.[0]?.textContent||sectionOf(row)?.value||sectionOf(row)?.selectedOptions?.[0]?.textContent||'';const section=sectionToken(rawSection);return code&&section?'code:'+code+'|section:'+section:''};
            const courseRows=()=>[...document.querySelectorAll('tr')].filter(row=>!!row.querySelector('input[type="checkbox"]')&&!!sectionOf(row)&&(!!courseIdOf(row)||!!codeOf(row)));
            const sectionOptionFor=(row,item)=>{
              const section=sectionOf(row); if(!section)return null;
              const wantedId=String(item?.sectionCreationId||'').trim();
              const exactId=[...section.options].find(option=>String(option.value||'').trim()===wantedId);
              if(exactId)return exactId;
              const wantedSection=sectionToken(item?.section||'');
              if(!wantedSection)return null;
              const byLabel=[...section.options].filter(option=>sectionToken(option.textContent)===wantedSection);
              return byLabel.length===1?byLabel[0]:null;
            };
            const rowForItem=item=>{
              const courseId=String(item?.courseCreationId||'').trim();
              const code=normalizeToken(item?.code||'');
              const rows=courseRows();
              const byId=courseId?rows.find(candidate=>courseIdOf(candidate)===courseId):null;
              if(byId)return byId;
              const byCode=code?rows.filter(candidate=>normalizeToken(codeOf(candidate))===code):[];
              const withSection=byCode.filter(candidate=>!!sectionOptionFor(candidate,item));
              return withSection.length===1?withSection[0]:(byCode.length===1?byCode[0]:null);
            };
            const step2Ready=()=>courseRows().length>0||!!document.querySelector(courseHiddenSelector);
            const isStep2Active=()=>{const tab=document.querySelector(step2TabSelector);const panel=document.querySelector(step2PanelSelector);if(tab)return tab.classList.contains('active')||tab.getAttribute('aria-selected')==='true'||tab.parentElement?.classList.contains('active');return !!(panel&&!panel.hidden&&panel.getAttribute('aria-hidden')!=='true'&&step2Ready())};
            const step2NextSelector='button:not([disabled]),input[type="button"]:not([disabled]),input[type="submit"]:not([disabled]),a[role="button"]';
            const step2Next=()=>[...document.querySelectorAll(step2NextSelector)].find(control=>{const label=String(control.innerText||control.textContent||control.value||control.getAttribute('aria-label')||'').replace(/\s+/g,' ').trim();return /\b(next|continue)\b/i.test(label)&&!/(final|confirm|submit|save)/i.test(label);});
            const waitForStep2=async(maxWait=12000)=>{const deadline=Date.now()+maxWait;while(Date.now()<deadline&&!step2Ready())await wait(100);return step2Ready();};
            const step2=document.querySelector(step2TabSelector);
            if(step2&&!isStep2Active()){step2.click();await waitForStep2(1200);}
            if(!step2Ready()){const next=step2Next();if(next)next.click();await waitForStep2();}
            if(!step2Ready())return{ok:false,status:'step2-unavailable',message:'Archers Hub Step 2 is still loading or did not expose selectable course rows.',totalCount:plan.length,selectedCount:0};
            const checkedBefore=new Set(courseRows().map(row=>{const checkbox=row.querySelector('input[type="checkbox"]');const section=sectionOf(row);return checkbox?.checked&&section?(courseIdOf(row)||normalizeToken(codeOf(row)))+'|'+String(section.value||'').trim():''}).filter(Boolean));
            const results=[];
            for(const item of plan){
              const courseId=String(item?.courseCreationId||'').trim();
              const row=rowForItem(item);
              if(!row){results.push({code:item?.code||'',section:item?.section||'',status:'course-not-listed'});continue;}
              const checkbox=row.querySelector('input[type="checkbox"]');
              if(!checkbox||checkbox.disabled){results.push({code:item?.code||codeOf(row),section:item?.section||'',status:'course-not-selectable'});continue;}
              const section=sectionOf(row);
              const option=sectionOptionFor(row,item);
              if(!section||!option){results.push({code:item?.code||codeOf(row),section:item?.section||'',status:'section-not-listed'});continue;}
              // Set the requested section before checking the row. The live
              // page uses the section change to bind the row's hidden IDs;
              // checking first can leave Save & Next with the old section.
              const optionValue=String(option.value||'').trim();
              if(String(section.value||'').trim()!==optionValue){section.value=optionValue;section.dispatchEvent(new Event('input',{bubbles:true}));section.dispatchEvent(new Event('change',{bubbles:true}));await wait(60);}
              const currentRow=rowForItem(item)||row;
              const currentCheckbox=currentRow.querySelector('input[type="checkbox"]');
              if(!currentCheckbox||currentCheckbox.disabled){results.push({code:item?.code||codeOf(row),section:item?.section||'',status:'course-not-selectable'});continue;}
              if(!currentCheckbox.checked)currentCheckbox.click();
              results.push({code:item?.code||codeOf(row),section:item?.section||String(option.text||'').trim(),courseCreationId:courseId||courseIdOf(row),sectionCreationId:String(option.value||'').trim(),status:'selected'});
            }
            const checkedAfter=new Set(courseRows().map(row=>{const checkbox=row.querySelector('input[type="checkbox"]');const section=sectionOf(row);return checkbox?.checked&&section?(courseIdOf(row)||normalizeToken(codeOf(row)))+'|'+String(section.value||'').trim():''}).filter(Boolean));
            const lostChecked=[...checkedBefore].filter(identity=>!checkedAfter.has(identity));
            if(lostChecked.length)return{ok:false,status:'selection-preservation-failed',message:'Archers Hub changed an existing checked class while preparing the incoming-term addition; Save & Next was not clicked.',results,totalCount:plan.length,selectedCount:results.filter(item=>item.status==='selected').length,preservedChecked:false};
            const missingRequested=plan.filter(item=>{const row=rowForItem(item);const checkbox=row?.querySelector('input[type="checkbox"]');const section=sectionOf(row);const option=sectionOptionFor(row,item);return !checkbox?.checked||!section||!option||String(section.value||'').trim()!==String(option.value||'').trim();});
            if(missingRequested.length)return{ok:false,status:'selection-failed',message:'Archers Hub did not keep every requested class checked with its requested section; Save & Next was not clicked.',results,totalCount:plan.length,selectedCount:results.filter(item=>item.status==='selected').length,preservedChecked:true};
            const failed=results.filter(item=>item.status!=='selected');
            if(failed.length){const detail=failed.map(item=>String(item.code||'course')+' '+String(item.section||'').trim()+' ['+item.status+']').join(', ');return{ok:false,status:'selection-failed',message:'Every planned course must match one selectable Archers Hub row and section before Save & Next is used. Unmatched: '+detail+'.',results,totalCount:plan.length,selectedCount:results.length-failed.length};}
            const save=document.querySelector('#btnEnlistment')||document.querySelector('[data-action*="enlist" i][data-action*="save" i]')||[...document.querySelectorAll('button,input[type="button"],input[type="submit"],a[role="button"]')].find(control=>/\bsave\s*(?:&|and)\s*next\b/i.test(String(control.innerText||control.textContent||control.value||control.getAttribute('aria-label')||'')));
            if(!save||save.disabled)return{ok:false,status:'enlistment-control-unavailable',message:'Archers Hub did not expose an enabled Save & Next control.',results,totalCount:plan.length,selectedCount:results.length};
            save.click();
            const deadline=Date.now()+10000;
            const step3TabSelector='a[href="#STEP3" i],[role="tab"][href="#STEP3" i],[role="tab"][aria-controls="#STEP3" i],[data-target="#STEP3" i],[data-bs-target="#STEP3" i],[id*="step3" i]';
            const step3PanelSelector='[id="STEP3" i],[data-step="3" i],[data-step-number="3" i],[data-step-panel="3" i]';
            const step3Active=()=>{const tabs=[...document.querySelectorAll(step3TabSelector)];const activeTab=tabs.find(tab=>tab.classList.contains('active')||tab.getAttribute('aria-selected')==='true'||tab.parentElement?.classList.contains('active'));const panels=[...document.querySelectorAll(step3PanelSelector)].filter(panel=>!panel.hidden&&panel.getAttribute('aria-hidden')!=='true'&&getComputedStyle(panel).display!=='none');return !!(activeTab||panels.length);};
            while(Date.now()<deadline){
              const notices=textOf('.iziToast,.swal2-container,.alert[role="alert"]');
              if(/section capacity is full|please select|not eligible|already registered|already completed|error occurred|unable to|failed/i.test(notices))return{ok:false,status:'portal-rejected',message:notices,results,totalCount:plan.length,selectedCount:results.length};
              if(step3Active())return{ok:true,status:'saved',source:'direct:/Enlistment_V2/SaveEnlistmentData',results,totalCount:plan.length,selectedCount:results.length,message:'Archers Hub accepted the selected classes through Save & Next and opened the review step.'};
              await wait(150);
            }
            return{ok:false,status:'save-timeout',message:'Save & Next was dispatched, but Archers Hub did not open the review step within 10 seconds.',results,totalCount:plan.length,selectedCount:results.length};
          }catch(error){return{ok:false,status:'request-failed',message:String(error?.message||error)}}
        })()
        """;
        var script = template.Replace("__PLAN__", planJson, StringComparison.Ordinal).Replace("__RECONCILE__", reconcile ? "true" : "false", StringComparison.Ordinal).Replace("__KNOWN_SAVED__", savedKeysJson, StringComparison.Ordinal);
        var result = await ExecuteJsonAsync(script, 50000);
        var statusText = result.TryGetProperty("status", out var status) && status.ValueKind == JsonValueKind.String ? status.GetString() : null;
        if (statusText is "step2-unavailable" or "enlistment-control-unavailable")
        {
            await NavigateAsync(EnlistmentUrl);
            result = await ExecuteJsonAsync(script, 50000);
        }
        return result;
    });

    private async Task EnsureSessionReadyAsync()
    {
        // Legacy stable-session marker retained: navigateWhenConnected: false; active requests now reselect Course Finder to avoid page races.
        await EnsureViewAsync(CourseFinderUrl, false, navigateWhenConnected: true);
        if (!_connected) await ProbeSessionAsync(publish: true, allowDisconnect: true);
    }

    private async Task EnsureViewAsync(string targetUrl, bool show, bool navigateWhenConnected = true)
    {
        if (_view is null) await CreateIntegratedPortalAsync();
        if (!string.Equals(_view!.Source?.AbsoluteUri, targetUrl, StringComparison.OrdinalIgnoreCase) && (navigateWhenConnected || !_connected)) await NavigateAsync(targetUrl);
        if (show) ShowPortal();
    }

    private async Task CreateIntegratedPortalAsync()
    {
        _host = new Panel { Dock = DockStyle.Fill, BackColor = Color.FromArgb(3,30,23), Visible = false };
        var bar = new Panel { Dock = DockStyle.Top, Height = 54, BackColor = Color.FromArgb(4,58,42), Padding = new Padding(16,8,12,8) };
        var title = new Label { AutoSize = true, Text = "DLSU  •  Secure Archers Hub sign-in", ForeColor = Color.White, Font = new Font("Segoe UI",11,FontStyle.Bold), Location = new Point(18,16) };
        _status = new Label { AutoSize = true, Text = "Your saved ArcherPlan browser profile keeps this session signed in.", ForeColor = Color.FromArgb(178,222,202), Font = new Font("Segoe UI",8), Location = new Point(292,19) };
        var close = new Button { Text = "Back to ArcherPlan", AutoSize = true, Dock = DockStyle.Right, FlatStyle = FlatStyle.Flat, ForeColor = Color.White, BackColor = Color.FromArgb(8,122,79) };
        close.FlatAppearance.BorderSize=0; close.Click += (_,_) => ClosePortal(); bar.Controls.Add(close); bar.Controls.Add(_status); bar.Controls.Add(title);
        _view = new WebView2 { Dock = DockStyle.Fill, BackColor = Color.White }; _host.Controls.Add(_view); _host.Controls.Add(bar); _surface.Controls.Add(_host);
        if (string.Equals(_profileName, "Default", StringComparison.Ordinal)) await _view.EnsureCoreWebView2Async(_environment);
        else
        {
            var options = _environment.CreateCoreWebView2ControllerOptions();
            options.ProfileName = _profileName;
            await _view.EnsureCoreWebView2Async(_environment, options);
        }
        _userAgent = _view.CoreWebView2.Settings.UserAgent ?? "";
        _view.CoreWebView2.Settings.IsStatusBarEnabled=false; _view.CoreWebView2.Settings.AreDefaultContextMenusEnabled=false;
        _view.CoreWebView2.WebMessageReceived += HandlePortalWebMessage;
        _view.CoreWebView2.NewWindowRequested += (_, e) =>
        {
            e.Handled = true;
            if (!string.IsNullOrWhiteSpace(e.Uri)) _view.CoreWebView2.Navigate(e.Uri);
            ShowPortal();
        };
        _view.CoreWebView2.NavigationCompleted += (_,_) => { if (_autoCloseAfterSignIn) StartSignInWatch(); };
    }

    private async Task RecreateForProfileAsync(string profileName)
    {
        _signInWatchVersion++;
        _view?.Dispose();
        _host?.Dispose();
        _view = null;
        _host = null;
        _status = null;
        _profileName = profileName;
        _connected = false;
        _cookiesPersisted = false;
        _accountId = "";
        _accountName = "";
        await CreateIntegratedPortalAsync();
        SessionChanged?.Invoke(JsonSerializer.SerializeToElement(new { connected = false, status = "profile-loading", account = new { id = "", name = "", profileKey = _profileName } }));
    }

    private void ShowPortal()
    {
        if (_host is null) return; _host.Visible=true; _host.BringToFront();
    }

    private void ShowPortalInSeparateWindow()
    {
        if (_host is null) return;
        if (_signInWindow is not null) { _signInWindow.Activate(); return; }
        _surface.Controls.Remove(_host);
        var window = new Form
        {
            Text = "ArcherPlan — Add Archers Hub account",
            StartPosition = FormStartPosition.CenterParent,
            MinimumSize = new Size(920, 680),
            Size = new Size(1120, 790),
            BackColor = Color.FromArgb(3, 30, 23),
            Icon = _owner.Icon
        };
        _signInWindow = window;
        _host.Dock = DockStyle.Fill;
        _host.Visible = true;
        window.Controls.Add(_host);
        window.FormClosed += (_, _) =>
        {
            if (!ReferenceEquals(_signInWindow, window)) return;
            _signInWindow = null;
            window.Controls.Remove(_host);
            ReattachPortalHost();
        };
        window.Show(_owner);
    }

    private void ReattachPortalHost()
    {
        if (_host is null) return;
        _host.Visible = false;
        _host.Parent?.Controls.Remove(_host);
        _surface.Controls.Add(_host);
        _host.Dock = DockStyle.Fill;
    }

    private async Task NavigateAsync(string url)
    {
        if (_view?.CoreWebView2 is null) return;
        var completion=new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        void Completed(object? _,CoreWebView2NavigationCompletedEventArgs __)=>completion.TrySetResult();
        _view.CoreWebView2.NavigationCompleted+=Completed; _view.CoreWebView2.Navigate(url); await Task.WhenAny(completion.Task,Task.Delay(12000)); _view.CoreWebView2.NavigationCompleted-=Completed;
    }

    private async Task<JsonElement> ProbeSessionAsync(bool publish, bool allowDisconnect)
    {
        if (_view?.CoreWebView2 is null) return Error("Archers Hub session is initializing.","initializing");
        const string script="""
        (()=>{const host=location.hostname.toLowerCase(),path=location.pathname.toLowerCase(),text=document.body?.innerText||'';const headerText=[...document.querySelectorAll('header,.navbar,.topbar,.user-info,.dropdown-user')].map(x=>x.innerText).join(' ').replace(/\s+/g,' ');const id=(headerText.match(/\b\d{7,9}\b/)||text.match(/\b\d{7,9}\b/)||[])[0]||'';const hasLoginForm=!!document.querySelector('input[type="password"],form[action*="Login" i],form[action*="SignIn" i]');const authControl=!!document.querySelector('a[href*="Logout" i],a[href*="Profile" i],.user-name,.username,.profile-name,.dropdown-user');const signedIn=host===__PORTAL_HOST__&&!/login|signin|account/.test(path)&&!hasLoginForm&&(/Student Dashboard|Course Finder|Curriculum Progression|Enlistment|Registered Courses/i.test(text)||authControl||!!id);const headerName=(headerText.match(/([A-Z][A-Z .,'-]{3,})\s+\d{7,9}/)||[])[1]||'';const candidates=[...document.querySelectorAll('.user-name,.username,.profile-name,.dropdown-user .dropdown-toggle')].map(x=>String(x.textContent||'').trim()).filter(x=>x&&x.length<80&&/[A-Za-z]{2}/.test(x));const name=(headerName.trim()||candidates[0]||'').replace(/^DLSU\s+/i,'').trim();return{connected:signedIn,account:{id:id||'dlsu-student',name:name||'DLSU Student'},url:location.href}})()
        """;
        var result=await ExecuteJsonAsync(script.Replace("__PORTAL_HOST__", JsonSerializer.Serialize(PortalHost), StringComparison.Ordinal), 15000); var connected=result.TryGetProperty("connected",out var value)&&value.ValueKind==JsonValueKind.True;
        if (!connected && !allowDisconnect && _connected)
        {
            return JsonSerializer.SerializeToElement(new { connected = true, account = new { id = _accountId, name = _accountName, profileKey = _profileName }, stable = true });
        }
        _connected=connected;
        if(connected&&result.TryGetProperty("account",out var account)){_accountId=account.TryGetProperty("id",out var id)?id.GetString()??"dlsu-student":"dlsu-student";_accountName=account.TryGetProperty("name",out var name)?name.GetString()??"DLSU Student":"DLSU Student";if(!_cookiesPersisted){await PersistSessionCookiesAsync();_cookiesPersisted=true;}if(_status is not null)_status.Text=$"Connected as {_accountName} · data requests now run directly in the background.";if(_autoCloseAfterSignIn){_autoCloseAfterSignIn=false;ClosePortal();}}
        var url = result.TryGetProperty("url", out var urlNode) ? urlNode.GetString() ?? "" : "";
        var state = JsonSerializer.SerializeToElement(new { connected, status = connected ? "connected" : "signed-out", account = new { id = connected ? _accountId : "", name = connected ? _accountName : "", profileKey = _profileName }, url });
        if (publish) SessionChanged?.Invoke(state); return state;
    }

    private async Task<JsonElement> ExecuteJsonAsync(string script, int timeoutMs = 30000)
    {
        if(_view?.CoreWebView2 is null)return Error("Archers Hub connection is unavailable.","connection-unavailable");
        var requestId = Guid.NewGuid().ToString("N");
        var completion = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        _pendingScripts[requestId] = completion;
        var idJson = JsonSerializer.Serialize(requestId);
        var wrapped = $$"""
        (()=>{const requestId={{idJson}};Promise.resolve({{script}}).then(value=>window.chrome.webview.postMessage({__archerPlanAsyncResult:true,requestId,ok:true,value:value??null})).catch(error=>window.chrome.webview.postMessage({__archerPlanAsyncResult:true,requestId,ok:false,error:String(error?.message||error)}));return true})()
        """;
        try
        {
            await _view.CoreWebView2.ExecuteScriptAsync(wrapped);
            var finished = await Task.WhenAny(completion.Task, Task.Delay(timeoutMs));
            if (finished != completion.Task) return Error("Archers Hub did not finish the data request in time.", "request-timeout");
            return await completion.Task;
        }
        catch (Exception ex)
        {
            return Error($"Archers Hub script could not run: {ex.Message}", "script-failed");
        }
        finally { _pendingScripts.TryRemove(requestId, out _); }
    }

    private void HandlePortalWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            using var document = JsonDocument.Parse(e.WebMessageAsJson);
            var root = document.RootElement;
            if (!root.TryGetProperty("__archerPlanAsyncResult", out var marker) || marker.ValueKind != JsonValueKind.True) return;
            var requestId = root.TryGetProperty("requestId", out var id) ? id.GetString() : null;
            if (string.IsNullOrWhiteSpace(requestId) || !_pendingScripts.TryGetValue(requestId, out var completion)) return;
            if (root.TryGetProperty("ok", out var ok) && ok.ValueKind == JsonValueKind.True && root.TryGetProperty("value", out var value)) completion.TrySetResult(value.Clone());
            else completion.TrySetResult(Error(root.TryGetProperty("error", out var error) ? error.GetString() ?? "Archers Hub request failed." : "Archers Hub request failed.", "request-failed"));
        }
        catch { }
    }

    private void StartSignInWatch()
    {
        var version = ++_signInWatchVersion;
        _ = WatchForAuthenticatedSessionAsync(version);
    }

    private async Task WatchForAuthenticatedSessionAsync(int version)
    {
        for (var attempt = 0; attempt < 80 && version == _signInWatchVersion && _autoCloseAfterSignIn; attempt++)
        {
            if (attempt > 0) await Task.Delay(750);
            var state = await ProbeSessionAsync(publish: false, allowDisconnect: false);
            if (!state.TryGetProperty("connected", out var connected) || connected.ValueKind != JsonValueKind.True) continue;
            _autoCloseAfterSignIn = false;
            ClosePortal();
            SessionChanged?.Invoke(state);
            return;
        }
    }

    private async Task PersistSessionCookiesAsync()
    {
        if (_view?.CoreWebView2 is null) return;
        var cookies = await _view.CoreWebView2.CookieManager.GetCookiesAsync(PortalBase);
        foreach (var cookie in cookies.Where(cookie => cookie.IsSession))
        {
            cookie.Expires = DateTime.Now.AddDays(7);
            _view.CoreWebView2.CookieManager.AddOrUpdateCookie(cookie);
        }
    }

    private static JsonElement Error(string message,string status)=>JsonSerializer.SerializeToElement(new{ok=false,status,message});
    public void Dispose(){_signInWindow?.Close();_view?.Dispose();_host?.Dispose();}
}
