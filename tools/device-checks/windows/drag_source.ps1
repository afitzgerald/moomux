param([string]$File, [int]$X, [int]$Y)
# A small window that starts an OLE drag of one file (CF_HDROP) on mouse down, like Explorer.
# Prints the screen point to press on, then "drag-result <effect>" after each drag.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$form = New-Object System.Windows.Forms.Form
$form.Text = 'drag source'
$form.TopMost = $true
$form.StartPosition = 'Manual'
$form.Location = New-Object System.Drawing.Point($X, $Y)
$form.Size = New-Object System.Drawing.Size(220, 140)
$label = New-Object System.Windows.Forms.Label
$label.Text = 'drag me'
$label.Dock = 'Fill'
$label.BackColor = [System.Drawing.Color]::LightYellow
$label.Add_MouseDown({
    $data = New-Object System.Windows.Forms.DataObject
    $files = New-Object System.Collections.Specialized.StringCollection
    [void]$files.Add($File)
    $data.SetFileDropList($files)
    $effect = $label.DoDragDrop($data, [System.Windows.Forms.DragDropEffects]::Copy)
    [Console]::Out.WriteLine("drag-result $effect")
    [Console]::Out.Flush()
})
$form.Controls.Add($label)
$form.Add_Shown({
    $p = $label.PointToScreen((New-Object System.Drawing.Point(100, 50)))
    [Console]::Out.WriteLine("$($p.X) $($p.Y)")
    [Console]::Out.Flush()
})
[System.Windows.Forms.Application]::Run($form)
