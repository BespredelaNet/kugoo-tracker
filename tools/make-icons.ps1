Add-Type -AssemblyName System.Drawing

function New-RoundedPath {
  param([float]$x,[float]$y,[float]$w,[float]$h,[float]$r)
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $p.AddArc($x, $y, $d, $d, 180, 90)
  $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  return $p
}

function New-KugooIcon {
  param([int]$size, [string]$outPath)

  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)

  $s = $size / 512.0
  $radius = 112 * $s
  $rect = New-Object System.Drawing.RectangleF(0, 0, $size, $size)
  $path = New-RoundedPath -x 0 -y 0 -w $size -h $size -r $radius

  $bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    $rect,
    [System.Drawing.Color]::FromArgb(255, 20, 25, 34),
    [System.Drawing.Color]::FromArgb(255, 8, 10, 14),
    [System.Drawing.Drawing2D.LinearGradientMode]::ForwardDiagonal)
  $g.FillPath($bg, $path)

  # мягкое оранжевое свечение сверху справа
  $glowPath = New-Object System.Drawing.Drawing2D.GraphicsPath
  $glowPath.AddEllipse((260 * $s), (-90 * $s), (330 * $s), (330 * $s))
  $glow = New-Object System.Drawing.Drawing2D.PathGradientBrush($glowPath)
  $glow.CenterColor = [System.Drawing.Color]::FromArgb(70, 255, 122, 26)
  $glow.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 255, 122, 26))
  $g.SetClip($path)
  $g.FillPath($glow, $glowPath)
  $g.ResetClip()

  # рамка
  $border = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(72, 255, 122, 26), (4 * $s))
  $g.DrawPath($border, $path)

  # буква K градиентом
  $mk = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    $rect,
    [System.Drawing.Color]::FromArgb(255, 255, 143, 58),
    [System.Drawing.Color]::FromArgb(255, 255, 176, 32),
    [System.Drawing.Drawing2D.LinearGradientMode]::ForwardDiagonal)
  $mk2 = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    $rect,
    [System.Drawing.Color]::FromArgb(255, 255, 176, 32),
    [System.Drawing.Color]::FromArgb(255, 61, 220, 132),
    [System.Drawing.Drawing2D.LinearGradientMode]::ForwardDiagonal)

  $pen = New-Object System.Drawing.Pen($mk, (34 * $s))
  $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round

  $pen2 = New-Object System.Drawing.Pen($mk2, (34 * $s))
  $pen2.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $pen2.EndCap = [System.Drawing.Drawing2D.LineCap]::Round

  $g.DrawLine($pen, (176 * $s), (132 * $s), (176 * $s), (380 * $s))
  $g.DrawLine($pen2, (176 * $s), (256 * $s), (304 * $s), (132 * $s))
  $g.DrawLine($pen2, (176 * $s), (256 * $s), (304 * $s), (380 * $s))

  $dot = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 255, 176, 32))
  $g.FillEllipse($dot, (330 * $s), (120 * $s), (52 * $s), (52 * $s))

  $g.Dispose()
  $bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Host "OK $outPath"
}

$dir = 'C:\Users\Admin\Desktop\kugoo-tracking'
New-KugooIcon -size 512 -outPath (Join-Path $dir 'icon-512.png')
New-KugooIcon -size 192 -outPath (Join-Path $dir 'icon-192.png')
New-KugooIcon -size 180 -outPath (Join-Path $dir 'apple-touch-icon.png')
New-KugooIcon -size 32 -outPath (Join-Path $dir 'favicon-32.png')
