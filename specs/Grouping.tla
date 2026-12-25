---- MODULE Grouping ----
CONSTANTS BrokenFilter, BrokenOrder, BrokenPin
VARIABLES workspace, main, child, hidden, pinned, bucket, taskGroup, spaceGroup, verified

Buckets == {"needs_input", "failed", "running", "attention", "done"}
Children == Buckets \cup {"initializing"}
Active == {"initializing", "running"}
Groups == Buckets \cup {"pinned"}

\* The parent and child are in different workspaces. Filtered details are private.
ChildSignal(c,h) ==
 IF BrokenFilter /\ h /\ c \in Active THEN "done"
 ELSE IF c \in Active THEN "running"
 ELSE IF h /\ c # "done" THEN "attention"
 ELSE c
Merge(s) ==
 IF "needs_input" \in s THEN "needs_input"
 ELSE IF "failed" \in s THEN "failed"
 ELSE IF BrokenOrder /\ "attention" \in s THEN "attention"
 ELSE IF "running" \in s THEN "running"
 ELSE IF "attention" \in s THEN "attention"
 ELSE "done"

\* A matching task receipt is present throughout. The separate Tree model
\* checks changes of identity, loss of binding and stale proof.
Render ==
 /\ bucket'=Merge({workspace', main', ChildSignal(child',hidden')})
 /\ taskGroup'=IF pinned' /\ ~BrokenPin THEN "pinned" ELSE bucket'
 /\ spaceGroup'=IF pinned' THEN "pinned" ELSE workspace'
 /\ verified'=(main' \in {"done","attention"} /\ child' \in {"done","attention"})

Init == /\ workspace="done" /\ main="done" /\ child="done" /\ hidden=FALSE /\ pinned=FALSE
        /\ bucket="done" /\ taskGroup="done" /\ spaceGroup="done" /\ verified=TRUE
Workspace == /\ workspace' \in Buckets /\ UNCHANGED <<main,child,hidden,pinned>> /\ Render
Parent == /\ main' \in Buckets /\ UNCHANGED <<workspace,child,hidden,pinned>> /\ Render
Child == /\ child' \in Children /\ UNCHANGED <<workspace,main,hidden,pinned>> /\ Render
Filter == /\ hidden'=~hidden /\ UNCHANGED <<workspace,main,child,pinned>> /\ Render
Pin == /\ pinned'=~pinned /\ UNCHANGED <<workspace,main,child,hidden>> /\ Render
Next == Workspace \/ Parent \/ Child \/ Filter \/ Pin

TypeOK ==
 /\ workspace \in Buckets /\ main \in Buckets /\ child \in Children
 /\ hidden \in BOOLEAN /\ pinned \in BOOLEAN /\ verified \in BOOLEAN
 /\ bucket \in Buckets /\ taskGroup \in Groups /\ spaceGroup \in Groups
PinPlacement ==
 /\ (pinned => (taskGroup="pinned" /\ spaceGroup="pinned"))
 /\ (~pinned => (taskGroup=bucket /\ spaceGroup=workspace))
HiddenActive ==
 (hidden /\ child \in Active) => (~verified /\ taskGroup # "done" /\ bucket # "done")
Priority ==
 LET visible == IF hidden THEN {workspace, main} ELSE {workspace, main, child}
 IN /\ ((bucket="needs_input") <=> ("needs_input" \in visible))
    /\ ((bucket="failed") <=> ("failed" \in visible /\ "needs_input" \notin visible))
    /\ ((bucket="running") <=> (("running" \in visible \/ child \in Active)
                                /\ "needs_input" \notin visible /\ "failed" \notin visible))
    /\ ((bucket="done") <=> (workspace="done" /\ main="done" /\ child="done"))
====
