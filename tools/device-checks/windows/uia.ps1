param([string]$Pattern = '')
# With no pattern: lists the top-level windows. With a pattern: dumps every element of the
# top-level windows whose class name matches it. Lines are name|type|class|x,y,w,h.
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]
$T = [System.Windows.Automation.TreeScope]
$C = [System.Windows.Automation.Condition]::TrueCondition
function Show($e, $indent) {
    $r = $e.Current.BoundingRectangle
    $x, $y, $w, $h = 0, 0, 0, 0
    if (-not $r.IsEmpty) { $x, $y, $w, $h = [int]$r.X, [int]$r.Y, [int]$r.Width, [int]$r.Height }
    '{0}{1}|{2}|{3}|{4},{5},{6},{7}' -f $indent, $e.Current.Name, $e.Current.ControlType.ProgrammaticName, $e.Current.ClassName, $x, $y, $w, $h
}
foreach ($w in $A::RootElement.FindAll($T::Children, $C)) {
    if (-not $Pattern) { Show $w ''; continue }
    if ($w.Current.ClassName -match $Pattern) {
        Show $w ''
        foreach ($d in $w.FindAll($T::Descendants, $C)) { Show $d '  ' }
    }
}
