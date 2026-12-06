param([string]$Path)
# Crops the taskbar to a PNG and counts the pixels close to the overlay badge's red (#d92d20).
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$tray = [System.Windows.Forms.Screen]::PrimaryScreen
$b = $tray.Bounds
$wa = $tray.WorkingArea
$h = [Math]::Max(48, $b.Bottom - $wa.Bottom)
$bmp = New-Object System.Drawing.Bitmap $b.Width, $h
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Left, $b.Bottom - $h, 0, 0, $bmp.Size)
$bmp.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
$count = 0
for ($y = 0; $y -lt $bmp.Height; $y++) {
    for ($x = 0; $x -lt $bmp.Width; $x++) {
        $c = $bmp.GetPixel($x, $y)
        if ([Math]::Abs($c.R - 217) -lt 20 -and [Math]::Abs($c.G - 45) -lt 20 -and [Math]::Abs($c.B - 32) -lt 20) { $count++ }
    }
}
"red=$count size=$($bmp.Width)x$($bmp.Height)"
$g.Dispose(); $bmp.Dispose()
