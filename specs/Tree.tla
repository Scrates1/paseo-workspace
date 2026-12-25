---- MODULE Tree ----
EXTENDS Naturals
CONSTANTS BrokenIdle, BrokenStale, BrokenUnread, BrokenPriority, BrokenFilter
VARIABLES main, sub, run, proof, unread, display, badge, filtered
vars == <<main,sub,run,proof,unread,display,badge,filtered>>
\* 0 idle, 1 running, 2 permission, 3 failure
Badge(m,s,r,p,u) ==
 IF m+s # 0 /\ ~BrokenPriority THEN 0
 ELSE IF BrokenUnread /\ u /\ r=2 THEN 0
 ELSE IF BrokenStale THEN p
 ELSE IF r=p THEN r ELSE 0
Show(m,s,r,b) ==
 IF m=2 \/ s=2 THEN "permission"
 ELSE IF m=3 \/ s=3 THEN "error"
 ELSE IF m=1 THEN "running"
 ELSE IF s=1 THEN IF BrokenIdle THEN "summary" ELSE "waiting"
 ELSE IF b#0 THEN "receipt" ELSE IF r#0 THEN "unknown" ELSE "summary"
Init == /\ main=0 /\ sub=0 /\ run=0 /\ proof=0 /\ unread=FALSE
        /\ display="summary" /\ badge=0 /\ filtered=0
Turn == \E x \in 0..3 :
 /\ main'=x /\ sub'=sub /\ run'=run /\ proof'=proof /\ unread'=(unread \/ (main=1 /\ x=0))
 /\ badge'=Badge(x,sub,run,proof,(unread \/ (main=1 /\ x=0)))
 /\ display'=Show(x,sub,run,Badge(x,sub,run,proof,(unread \/ (main=1 /\ x=0))))
 /\ filtered'=IF BrokenFilter THEN Badge(main',0,run',proof',unread') ELSE badge'
Child == \E x \in 0..3 :
 /\ main'=main /\ sub'=x /\ run'=run /\ proof'=proof /\ unread'=(unread)
 /\ badge'=Badge(main,x,run,proof,(unread))
 /\ display'=Show(main,x,run,Badge(main,x,run,proof,(unread)))
 /\ filtered'=IF BrokenFilter THEN Badge(main',0,run',proof',unread') ELSE badge'
Bind == \E x \in 1..2 :
 /\ main'=main /\ sub'=sub /\ run'=x /\ proof'=proof /\ unread'=(unread)
 /\ badge'=Badge(main,sub,x,proof,(unread))
 /\ display'=Show(main,sub,x,Badge(main,sub,x,proof,(unread)))
 /\ filtered'=IF BrokenFilter THEN Badge(main',0,run',proof',unread') ELSE badge'
Verify ==
 /\ main'=main /\ sub'=sub /\ run'=run /\ proof'=run /\ unread'=(unread)
 /\ badge'=Badge(main,sub,run,run,(unread))
 /\ display'=Show(main,sub,run,Badge(main,sub,run,run,(unread)))
 /\ filtered'=IF BrokenFilter THEN Badge(main',0,run',proof',unread') ELSE badge'
Drop ==
 /\ main'=main /\ sub'=sub /\ run'=0 /\ proof'=proof /\ unread'=(unread)
 /\ badge'=Badge(main,sub,0,proof,(unread))
 /\ display'=Show(main,sub,0,Badge(main,sub,0,proof,(unread)))
 /\ filtered'=IF BrokenFilter THEN Badge(main',0,run',proof',unread') ELSE badge'
Settle ==
 /\ main'=0 /\ sub'=0 /\ run'=run /\ proof'=proof /\ unread'=(unread)
 /\ badge'=Badge(0,0,run,proof,(unread))
 /\ display'=Show(0,0,run,Badge(0,0,run,proof,(unread)))
 /\ filtered'=IF BrokenFilter THEN Badge(main',0,run',proof',unread') ELSE badge'
Next == Turn \/ Child \/ Bind \/ Verify \/ Drop \/ Settle
LiveSpec == Init /\ [][Next]_vars /\ WF_vars(Settle)
Drains == (main+sub>0) ~> (main+sub=0)
TypeOK == /\ main \in 0..3 /\ sub \in 0..3 /\ run \in 0..2 /\ proof \in 0..2
          /\ unread \in BOOLEAN /\ badge \in 0..2 /\ filtered \in 0..2
          /\ display \in {"permission","error","running","waiting","receipt","unknown","summary"}
FilterSafe == (main+sub>0 => filtered=0) /\ (main+sub=0 => filtered=badge)
ChildVisible == (main=0 /\ sub=1) => display="waiting"
BoundOnly == badge#0 => (badge=run /\ badge=proof)
EveryRun == (run#0 /\ proof=run /\ main+sub=0) => (badge=run /\ display="receipt")
Priority == /\ (main+sub>0 => badge=0)
            /\ ((main=2 \/ sub=2) => display="permission")
            /\ ((main#2 /\ sub#2 /\ (main=3 \/ sub=3)) => display="error")
====
