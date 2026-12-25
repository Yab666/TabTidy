param([Parameter(Mandatory)][int]$BrowserProcess)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::RootElement
$process = [System.Windows.Automation.PropertyCondition]::new(
  [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $BrowserProcess)
$item = [System.Windows.Automation.PropertyCondition]::new(
  [System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::MenuItem)

# Edge can expose the native popup in the accessibility tree after the host window.
# Only enumerate windows that belong to this test's isolated browser process.
$timer = [Diagnostics.Stopwatch]::StartNew()
do {
  $windows = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $process)
  foreach ($window in $windows) {
    try {
      $menus = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $item)
      foreach ($menu in $menus) {
        if ($menu.Current.Name -match 'TabTidy' -and $menu.Current.IsEnabled) {
          $invoke = $menu.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
          $invoke.Invoke()
          Write-Output 'Invoked the TabTidy menu item in the isolated browser.'
          exit 0
        }
      }
    } catch [System.Windows.Automation.ElementNotAvailableException] {
      # A transient popup can close while the accessibility tree is being read.
    }
  }
  Start-Sleep -Milliseconds 120
} while ($timer.ElapsedMilliseconds -lt 2400)
throw 'TabTidy menu item not found in the isolated browser.'
