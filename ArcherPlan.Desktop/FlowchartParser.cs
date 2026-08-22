using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using UglyToad.PdfPig;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage.Streams;

namespace ArcherPlan.Desktop;

internal sealed class FlowchartDependency
{
    public string code { get; init; } = "";
    public string type { get; init; } = "hard";
}

internal sealed class FlowchartCourse
{
    public string code { get; init; } = "";
    public string title { get; init; } = "";
    public double units { get; init; }
    public int termIndex { get; init; } = -1;
    public string academicYear { get; init; } = "";
    public int term { get; init; }
    public List<FlowchartDependency> prerequisites { get; init; } = [];
}

internal sealed class FlowchartParseResult
{
    public bool ok { get; init; } = true;
    public string source { get; init; } = "";
    public int pages { get; init; } = 1;
    public string[] codes { get; init; } = [];
    public string[] links { get; init; } = [];
    public FlowchartCourse[] courses { get; init; } = [];
    public int dependencyCount { get; init; }
    public int hardCount { get; init; }
    public int softCount { get; init; }
    public int corequisiteCount { get; init; }
    public double confidence { get; init; }
    public string[] warnings { get; init; } = [];
}

internal static class FlowchartParser
{
    private sealed record Token(string Text, double Left, double Right, double Bottom, double Top);
    private sealed record PdfHeader(double Start, double TitleStart, double UnitStart, double PrerequisiteStart, double End, double Bottom, string AcademicYear, int Term, int TermIndex);
    private sealed record PdfCourseRow(string Code, double Bottom, PdfHeader Header);
    private sealed record OcrToken(string Text, double Left, double Top, double Width, double Height)
    {
        public double CenterY => Top + Height / 2;
    }

    private static readonly Regex CourseCodePattern = new(@"^[A-Z][A-Z0-9.\-]{3,11}$", RegexOptions.Compiled | RegexOptions.IgnoreCase);
    private static readonly HashSet<string> NonCourseWords = new(StringComparer.OrdinalIgnoreCase)
    {
        "COURSE", "CODE", "TITLE", "UNITS", "UNIT", "ECTS", "TERM", "FIRST", "SECOND", "THIRD", "TOTAL",
        "ACADEMIC", "YEAR", "PREREQUISITES", "PREREQUISITE", "COREQUISITES", "CHECKLIST", "LEGEND", "CONT"
    };

    public static async Task<FlowchartParseResult> ParseAsync(byte[] bytes, string fileName, IEnumerable<string>? knownCourseCodes = null)
    {
        if (bytes.Length == 0) throw new InvalidDataException("The selected flowchart is empty.");
        if (bytes.Length > 25 * 1024 * 1024) throw new InvalidDataException("The selected flowchart is larger than 25 MB.");
        var isPdf = bytes.Length > 4 && bytes[0] == 0x25 && bytes[1] == 0x50 && bytes[2] == 0x44 && bytes[3] == 0x46;
        return isPdf || fileName.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase)
            ? ParsePdf(bytes)
            : await ParseImageAsync(bytes, knownCourseCodes ?? []);
    }

    private static FlowchartParseResult ParsePdf(byte[] bytes)
    {
        using var pdf = PdfDocument.Open(bytes);
        var parsed = new Dictionary<string, FlowchartCourse>(StringComparer.OrdinalIgnoreCase);
        var allText = new List<string>();
        var baseYear = int.MaxValue;

        foreach (var page in pdf.GetPages())
        {
            var tokens = page.GetWords().Select(word => new Token(word.Text, word.BoundingBox.Left, word.BoundingBox.Right, word.BoundingBox.Bottom, word.BoundingBox.Top)).ToList();
            allText.AddRange(tokens.Select(token => token.Text));
            foreach (Match match in Regex.Matches(string.Join(" ", tokens.Select(token => token.Text)), @"\b20\d{2}-20\d{2}\b"))
                if (int.TryParse(match.Value[..4], out var year)) baseYear = Math.Min(baseYear, year);
        }
        if (baseYear == int.MaxValue) baseYear = 0;

        foreach (var page in pdf.GetPages())
        {
            var tokens = page.GetWords().Select(word => new Token(word.Text, word.BoundingBox.Left, word.BoundingBox.Right, word.BoundingBox.Bottom, word.BoundingBox.Top)).ToList();
            var rows = ClusterPdfRows(tokens);
            var headers = FindPdfHeaders(rows, page.Width, baseYear);
            var parsedRows = new List<PdfCourseRow>();
            foreach (var row in rows)
            {
                foreach (var layout in headers.GroupBy(header => Math.Round(header.Start, 1)).Select(group => group.First()))
                {
                    var side = row.Where(token => token.Left >= layout.Start - 1 && token.Left < layout.End).OrderBy(token => token.Left).ToList();
                    var codeToken = side.FirstOrDefault(token => token.Left < layout.TitleStart - 1);
                    if (codeToken is null) continue;
                    var code = NormalizeCode(codeToken.Text);
                    if (!IsCourseCode(code)) continue;
                    var unitToken = side.FirstOrDefault(token => token.Left >= layout.UnitStart - 2 && token.Left < layout.PrerequisiteStart - 1 && Regex.IsMatch(token.Text, @"^\(?\d+(?:\.\d+)?\)?$"));
                    if (unitToken is null) continue;
                    var header = headers.Where(candidate => Math.Abs(candidate.Start - layout.Start) < 2 && candidate.Bottom > row.Average(token => token.Bottom)).OrderBy(candidate => candidate.Bottom).FirstOrDefault();
                    if (header is null) continue;
                    var title = string.Join(" ", side.Where(token => token.Left >= layout.TitleStart - 1 && token.Left < layout.UnitStart - 1).Select(token => token.Text));
                    var rawPrerequisites = string.Join(" ", side.Where(token => token.Left >= layout.PrerequisiteStart - 2).Select(token => token.Text));
                    var prerequisites = ParseTypedPrerequisites(rawPrerequisites);
                    var units = ParseUnits(unitToken.Text);
                    MergeCourse(parsed, new FlowchartCourse { code = code, title = title, units = units, academicYear = header.AcademicYear, term = header.Term, termIndex = header.TermIndex, prerequisites = prerequisites });
                    parsedRows.Add(new PdfCourseRow(code, row.Average(token => token.Bottom), header));
                }
            }
            foreach (var section in parsedRows.GroupBy(item => $"{item.Header.Start:F1}:{item.Header.Bottom:F1}"))
            {
                var ordered = section.OrderByDescending(item => item.Bottom).ToList();
                for (var index = 0; index < ordered.Count; index++)
                {
                    var item = ordered[index];
                    var upper = index == 0 ? item.Header.Bottom - 0.2 : (ordered[index - 1].Bottom + item.Bottom) / 2;
                    var nextHeader = headers.Where(header => Math.Abs(header.Start - item.Header.Start) < 2 && header.Bottom < item.Header.Bottom).OrderByDescending(header => header.Bottom).FirstOrDefault();
                    var lower = index == ordered.Count - 1 ? (nextHeader?.Bottom ?? 0) + 0.2 : (item.Bottom + ordered[index + 1].Bottom) / 2;
                    var raw = string.Join(" ", tokens.Where(token => token.Left >= item.Header.PrerequisiteStart - 2 && token.Left < item.Header.End && token.Bottom < upper && token.Bottom > lower).OrderByDescending(token => token.Bottom).ThenBy(token => token.Left).Select(token => token.Text));
                    var dependencies = ParseTypedPrerequisites(raw);
                    if (dependencies.Count > 0 && parsed.TryGetValue(item.Code, out var existing)) MergeCourse(parsed, new FlowchartCourse { code = item.Code, prerequisites = dependencies, termIndex = existing.termIndex, academicYear = existing.academicYear, term = existing.term });
                }
            }
        }

        if (parsed.Count == 0)
        {
            foreach (var code in Regex.Matches(string.Join(" ", allText).ToUpperInvariant(), @"\b[A-Z]{2,6}[A-Z0-9.\-]{2,8}\b").Select(match => NormalizeCode(match.Value)).Where(IsCourseCode).Distinct(StringComparer.OrdinalIgnoreCase))
                parsed[code] = new FlowchartCourse { code = code, units = 3 };
        }
        return BuildResult("pdf-checklist-table", pdf.NumberOfPages, parsed.Values, parsed.Count > 0 ? 0.99 : 0.55, parsed.Count > 0 ? [] : ["No checklist table was found; only course codes were recovered from selectable PDF text."]);
    }

    private static List<List<Token>> ClusterPdfRows(List<Token> tokens)
    {
        var rows = new List<List<Token>>();
        foreach (var token in tokens.OrderByDescending(token => token.Bottom).ThenBy(token => token.Left))
        {
            var row = rows.LastOrDefault(candidate => Math.Abs(candidate.Average(item => item.Bottom) - token.Bottom) <= 1.4);
            if (row is null) rows.Add([token]); else row.Add(token);
        }
        return rows.Select(row => row.OrderBy(token => token.Left).ToList()).ToList();
    }

    private static List<PdfHeader> FindPdfHeaders(List<List<Token>> rows, double pageWidth, int baseYear)
    {
        var headers = new List<PdfHeader>();
        foreach (var row in rows)
        {
            var prerequisiteHeaders = row.Where(token => IsPrerequisiteHeader(token.Text)).ToList();
            foreach (var prerequisite in prerequisiteHeaders)
            {
                var units = row.Where(token => token.Left < prerequisite.Left && token.Text.Equals("Units", StringComparison.OrdinalIgnoreCase)).OrderByDescending(token => token.Left).FirstOrDefault();
                if (units is null) continue;
                var courseWords = row.Where(token => token.Left < units.Left && token.Text.Equals("Course", StringComparison.OrdinalIgnoreCase)).OrderBy(token => token.Left).ToList();
                if (courseWords.Count < 2) continue;
                var start = courseWords[^2].Left;
                var titleStart = courseWords[^1].Left;
                var nextStart = row.Where(token => token.Left > prerequisite.Left && token.Text.Equals("Course", StringComparison.OrdinalIgnoreCase)).Select(token => token.Left).DefaultIfEmpty(pageWidth).Min();
                var end = nextStart < pageWidth ? nextStart - 1 : pageWidth;
                var nearbyAbove = rows.Where(candidate => candidate.Average(token => token.Bottom) > row.Average(token => token.Bottom) && candidate.Average(token => token.Bottom) - row.Average(token => token.Bottom) < 22)
                    .SelectMany(candidate => candidate.Where(token => token.Left >= start && token.Left < end)).ToList();
                var context = string.Join(" ", nearbyAbove.OrderByDescending(token => token.Bottom).ThenBy(token => token.Left).Select(token => token.Text));
                var yearMatch = Regex.Match(context, @"\b(20\d{2})-(20\d{2})\b");
                var termMatch = Regex.Match(context, @"\bTerm\s*([123])\b", RegexOptions.IgnoreCase);
                var academicYear = yearMatch.Success ? yearMatch.Value : "";
                var term = termMatch.Success ? int.Parse(termMatch.Groups[1].Value) : 0;
                var year = yearMatch.Success ? int.Parse(yearMatch.Groups[1].Value) : baseYear;
                var termIndex = baseYear > 0 && term > 0 ? (year - baseYear) * 3 + term - 1 : -1;
                headers.Add(new PdfHeader(start, titleStart, units.Left, prerequisite.Left, end, row.Average(token => token.Bottom), academicYear, term, termIndex));
            }
        }
        var starts = headers.Select(header => header.Start).DistinctBy(value => Math.Round(value, 1)).OrderBy(value => value).ToList();
        return headers.Select(header =>
        {
            var next = starts.FirstOrDefault(value => value > header.Start + 2);
            return header with { End = next > 0 ? next - 1 : pageWidth };
        }).ToList();
    }

    private static async Task<FlowchartParseResult> ParseImageAsync(byte[] bytes, IEnumerable<string> knownCourseCodes)
    {
        var prepared = PrepareOcrImage(bytes);
        using var randomAccess = new InMemoryRandomAccessStream();
        using (var writer = new DataWriter(randomAccess))
        {
            writer.WriteBytes(prepared);
            await writer.StoreAsync();
            writer.DetachStream();
        }
        randomAccess.Seek(0);
        var decoder = await BitmapDecoder.CreateAsync(randomAccess);
        using var bitmap = await decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied);
        var engine = OcrEngine.TryCreateFromUserProfileLanguages() ?? throw new InvalidOperationException("Windows OCR language data is not installed.");
        var result = await engine.RecognizeAsync(bitmap);
        var tokens = result.Lines.SelectMany(line => line.Words).Select(word => new OcrToken(word.Text, word.BoundingRect.X, word.BoundingRect.Y, word.BoundingRect.Width, word.BoundingRect.Height)).ToList();
        var prerequisiteXs = ClusterNumbers(tokens.Where(token => IsPrerequisiteHeader(token.Text)).Select(token => token.Left), bitmap.PixelWidth * 0.04).OrderBy(value => value).ToList();
        if (prerequisiteXs.Count == 0) throw new InvalidDataException("No prerequisite table headings were recognized in this image. Use the original high-resolution flowchart image.");
        var columnCount = Math.Clamp(prerequisiteXs.Count, 1, 4);
        var gaps = prerequisiteXs.Zip(prerequisiteXs.Skip(1), (left, right) => right - left).OrderBy(value => value).ToList();
        var columnWidth = gaps.Count > 0 ? gaps[gaps.Count / 2] : Math.Min(bitmap.PixelWidth, prerequisiteXs[0] / 0.8);
        var firstColumnStart = Math.Max(0, prerequisiteXs[0] - columnWidth * 0.8);
        var columnStarts = Enumerable.Range(0, columnCount).Select(index => firstColumnStart + index * columnWidth).ToArray();
        var termBands = ClusterNumbers(tokens.Where(token => IsTermHeader(token.Text)).Select(token => token.Top), bitmap.PixelHeight * 0.035).OrderBy(value => value).ToList();
        var firstTableTop = tokens.Where(token => IsPrerequisiteHeader(token.Text)).Select(token => token.Top).DefaultIfEmpty(0).Min();
        var detected = new List<(FlowchartCourse Course, int Column, double Y)>();

        for (var column = 0; column < columnCount; column++)
        {
            var start = columnStarts[column];
            var end = (column + 1) * columnWidth;
            var candidates = tokens.Where(token => token.Left >= start && token.Left < start + columnWidth * 0.19)
                .Where(token => token.CenterY > firstTableTop)
                .Select(token => (Token: token, Code: NormalizeOcrCourseCode(token.Text)))
                .Where(item => IsCourseCode(item.Code))
                .OrderBy(item => item.Token.CenterY).ToList();
            foreach (var item in candidates)
            {
                var termBand = termBands.Count == 0 ? -1 : Math.Max(0, termBands.FindLastIndex(value => value < item.Token.CenterY));
                var termIndex = termBand < 0 ? -1 : termBand * columnCount + column;
                var titleWords = tokens.Where(token => token.CenterY >= item.Token.Top - item.Token.Height && token.CenterY <= item.Token.Top + item.Token.Height * 2.2 && token.Left >= start + columnWidth * 0.15 && token.Left < start + columnWidth * 0.67).OrderBy(token => token.Left).Select(token => token.Text);
                detected.Add((new FlowchartCourse { code = item.Code, title = string.Join(" ", titleWords), units = 3, termIndex = termIndex, term = column + 1 }, column, item.Token.CenterY));
            }
        }

        var canonicalCodes = CanonicalizeOcrCourseSet(detected.Select(item => item.Course.code).Distinct(StringComparer.OrdinalIgnoreCase).ToList(), knownCourseCodes);
        var courses = detected.GroupBy(item => item.Course.code, StringComparer.OrdinalIgnoreCase).Select(group => group.First()).ToList();
        for (var index = 0; index < courses.Count; index++)
        {
            var item = courses[index];
            var canonical = canonicalCodes.TryGetValue(item.Course.code, out var replacement) ? replacement : item.Course.code;
            item = (new FlowchartCourse { code = canonical, title = item.Course.title, units = item.Course.units, termIndex = item.Course.termIndex, term = item.Course.term }, item.Column, item.Y);
            courses[index] = item;
        }
        var known = courses.Select(item => item.Course).GroupBy(course => course.code, StringComparer.OrdinalIgnoreCase).Select(group => group.First()).ToList();

        foreach (var item in courses)
        {
            var sameColumn = courses.Where(candidate => candidate.Column == item.Column).OrderBy(candidate => candidate.Y).ToList();
            var position = sameColumn.FindIndex(candidate => ReferenceEquals(candidate.Course, item.Course) || candidate.Course.code == item.Course.code && Math.Abs(candidate.Y - item.Y) < 1);
            if (position < 0) position = sameColumn.FindIndex(candidate => candidate.Course.code == item.Course.code);
            var top = position <= 0 ? item.Y - bitmap.PixelHeight * 0.012 : (sameColumn[position - 1].Y + item.Y) / 2;
            var bottom = position < 0 || position >= sameColumn.Count - 1 ? item.Y + bitmap.PixelHeight * 0.018 : (item.Y + sameColumn[position + 1].Y) / 2;
            var start = columnStarts[item.Column];
            var raw = tokens.Where(token => token.CenterY >= top && token.CenterY < bottom && token.Left >= start + columnWidth * 0.70 && token.Left < start + columnWidth * 0.94)
                .Select(token => NormalizeOcrCourseCode(token.Text)).Where(IsCourseCode).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            var resolved = raw.Select(value => ResolveOcrCode(value, item.Course, known)).Where(value => !string.IsNullOrWhiteSpace(value) && !value.Equals(item.Course.code, StringComparison.OrdinalIgnoreCase)).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            if (raw.Count > 0 && resolved.Count == 0)
            {
                var inferred = SequencePredecessor(item.Course.code, known);
                if (!string.IsNullOrWhiteSpace(inferred)) resolved.Add(inferred);
            }
            item.Course.prerequisites.AddRange(resolved.Select(code => new FlowchartDependency { code = code, type = "hard" }));
        }

        var distinct = known.OrderBy(course => course.termIndex).ThenBy(course => course.code).ToList();
        var dependencyCount = distinct.Sum(course => course.prerequisites.Count);
        var confidence = Math.Clamp(0.58 + Math.Min(0.25, distinct.Count / 200d) + Math.Min(0.12, dependencyCount / 100d), 0.58, 0.9);
        return BuildResult("windows-ocr-prerequisite-table", 1, distinct, confidence,
            ["Image flowcharts are read locally with Windows OCR. Review the imported prerequisite links when the source image uses very small text."]);
    }

    private static byte[] PrepareOcrImage(byte[] bytes)
    {
        using var sourceStream = new MemoryStream(bytes);
        using var source = new Bitmap(sourceStream);
        var scale = Math.Min(4d, Math.Min(7000d / source.Width, 7000d / source.Height));
        scale = Math.Max(1d, scale);
        using var target = new Bitmap((int)Math.Round(source.Width * scale), (int)Math.Round(source.Height * scale), PixelFormat.Format32bppArgb);
        using (var graphics = Graphics.FromImage(target))
        {
            graphics.Clear(Color.White);
            graphics.CompositingQuality = CompositingQuality.HighQuality;
            graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
            graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
            graphics.DrawImage(source, new Rectangle(0, 0, target.Width, target.Height));
        }
        SharpenInPlace(target);
        using var output = new MemoryStream();
        target.Save(output, ImageFormat.Png);
        return output.ToArray();
    }

    private static void SharpenInPlace(Bitmap bitmap)
    {
        var rectangle = new Rectangle(0, 0, bitmap.Width, bitmap.Height);
        var data = bitmap.LockBits(rectangle, ImageLockMode.ReadWrite, PixelFormat.Format32bppArgb);
        try
        {
            var length = Math.Abs(data.Stride) * data.Height;
            var source = new byte[length];
            var output = new byte[length];
            Marshal.Copy(data.Scan0, source, 0, length);
            System.Buffer.BlockCopy(source, 0, output, 0, length);
            for (var y = 1; y < data.Height - 1; y++)
            {
                for (var x = 1; x < data.Width - 1; x++)
                {
                    var offset = y * data.Stride + x * 4;
                    for (var channel = 0; channel < 3; channel++)
                    {
                        var value = source[offset + channel] * 5 - source[offset - 4 + channel] - source[offset + 4 + channel] - source[offset - data.Stride + channel] - source[offset + data.Stride + channel];
                        output[offset + channel] = (byte)Math.Clamp(value, 0, 255);
                    }
                }
            }
            Marshal.Copy(output, 0, data.Scan0, length);
        }
        finally { bitmap.UnlockBits(data); }
    }

    private static void MergeCourse(Dictionary<string, FlowchartCourse> courses, FlowchartCourse incoming)
    {
        if (!courses.TryGetValue(incoming.code, out var existing)) { courses[incoming.code] = incoming; return; }
        var dependencies = existing.prerequisites.Concat(incoming.prerequisites).GroupBy(item => $"{item.type}:{item.code}", StringComparer.OrdinalIgnoreCase).Select(group => group.First()).ToList();
        courses[incoming.code] = new FlowchartCourse
        {
            code = existing.code,
            title = string.IsNullOrWhiteSpace(existing.title) ? incoming.title : existing.title,
            units = existing.units > 0 ? existing.units : incoming.units,
            termIndex = existing.termIndex >= 0 ? existing.termIndex : incoming.termIndex,
            academicYear = string.IsNullOrWhiteSpace(existing.academicYear) ? incoming.academicYear : existing.academicYear,
            term = existing.term > 0 ? existing.term : incoming.term,
            prerequisites = dependencies
        };
    }

    private static List<FlowchartDependency> ParseTypedPrerequisites(string raw)
    {
        var dependencies = new List<FlowchartDependency>();
        foreach (Match match in Regex.Matches(raw.ToUpperInvariant(), @"\((H|S|C|E)\)\s*([A-Z][A-Z0-9.\-]{3,11})"))
        {
            var type = match.Groups[1].Value switch { "S" => "soft", "C" => "corequisite", "E" => "equivalent", _ => "hard" };
            var code = NormalizeCode(match.Groups[2].Value.TrimEnd(',', ';'));
            if (IsCourseCode(code)) dependencies.Add(new FlowchartDependency { code = code, type = type });
        }
        if (dependencies.Count == 0 && raw.Trim() is not "" and not "-")
        {
            dependencies.AddRange(Regex.Matches(raw.ToUpperInvariant(), @"\b[A-Z][A-Z0-9.\-]{3,11}\b").Select(match => NormalizeCode(match.Value)).Where(IsCourseCode).Select(code => new FlowchartDependency { code = code, type = "hard" }));
        }
        return dependencies.GroupBy(item => $"{item.type}:{item.code}", StringComparer.OrdinalIgnoreCase).Select(group => group.First()).ToList();
    }

    private static FlowchartParseResult BuildResult(string source, int pages, IEnumerable<FlowchartCourse> sourceCourses, double confidence, string[] warnings)
    {
        var courses = sourceCourses.Where(course => IsCourseCode(course.code)).GroupBy(course => course.code, StringComparer.OrdinalIgnoreCase).Select(group => group.First()).OrderBy(course => course.termIndex < 0 ? int.MaxValue : course.termIndex).ThenBy(course => course.code).ToArray();
        var sequential = courses.SelectMany(course => course.prerequisites.Where(dependency => dependency.type is "hard" or "soft").Select(dependency => $"{course.code}: {dependency.code}"))
            .Distinct(StringComparer.OrdinalIgnoreCase).OrderBy(value => value).ToArray();
        return new FlowchartParseResult
        {
            source = source,
            pages = pages,
            codes = courses.Select(course => course.code).Distinct(StringComparer.OrdinalIgnoreCase).ToArray(),
            links = sequential,
            courses = courses,
            dependencyCount = courses.Sum(course => course.prerequisites.Count),
            hardCount = courses.Sum(course => course.prerequisites.Count(dependency => dependency.type == "hard")),
            softCount = courses.Sum(course => course.prerequisites.Count(dependency => dependency.type == "soft")),
            corequisiteCount = courses.Sum(course => course.prerequisites.Count(dependency => dependency.type == "corequisite")),
            confidence = confidence,
            warnings = warnings
        };
    }

    private static string NormalizeCode(string value) => Regex.Replace(value.ToUpperInvariant().Trim().Trim(',', ';', ':'), @"[^A-Z0-9.\-]", "");

    private static string NormalizeOcrCourseCode(string value)
    {
        var normalized = value.ToUpperInvariant().Replace('„', '.').Replace('“', '.').Replace('”', '.').Replace('’', '.').Replace('‘', '.');
        normalized = Regex.Replace(normalized, @"[^A-Z0-9.\-]", "");
        return normalized;
    }

    private static bool IsCourseCode(string value)
    {
        if (!CourseCodePattern.IsMatch(value) || NonCourseWords.Contains(value)) return false;
        if (new[] { "COURSE", "TITLE", "UNITS", "TERM", "TOTAL", "ACADEMIC", "PREREQUISITES" }.Any(word => OcrDistance(value, word) <= 2)) return false;
        if (value.Length > 9 && !value.Any(char.IsDigit)) return false;
        return value.Any(char.IsDigit) || value.All(character => char.IsUpper(character) || character is '.' or '-') && value.Length is >= 5 and <= 8;
    }

    private static double ParseUnits(string value) => double.TryParse(value.Trim('(', ')'), out var units) ? units : 0;
    private static string LettersOnly(string value) => Regex.Replace(value.ToUpperInvariant(), "[^A-Z]", "");
    private static bool IsPrerequisiteHeader(string value) { var letters = LettersOnly(value); return letters.StartsWith("PRE") && letters.Contains("REQU"); }
    private static bool IsTermHeader(string value) { var letters = LettersOnly(value); return letters is "FIRST" or "SECOND" or "THIRD" || letters.StartsWith("ACADEMIC"); }

    private static List<double> ClusterNumbers(IEnumerable<double> values, double tolerance)
    {
        var clusters = new List<List<double>>();
        foreach (var value in values.OrderBy(value => value))
        {
            var cluster = clusters.LastOrDefault(candidate => Math.Abs(candidate.Average() - value) <= tolerance);
            if (cluster is null) clusters.Add([value]); else cluster.Add(value);
        }
        return clusters.Select(cluster => cluster.Average()).ToList();
    }

    private static Dictionary<string, string> CanonicalizeOcrCourseSet(List<string> values, IEnumerable<string> knownCourseCodes)
    {
        var map = values.Distinct(StringComparer.OrdinalIgnoreCase).ToDictionary(value => value, value => value, StringComparer.OrdinalIgnoreCase);
        var known = knownCourseCodes.Select(NormalizeCode).Where(IsCourseCode).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        foreach (var value in map.Keys.ToList())
        {
            var match = known.Select(code => new { code, distance = OcrDistance(value, code) }).OrderBy(item => item.distance).FirstOrDefault();
            if (match is not null && match.distance <= Math.Max(1, Math.Ceiling(Math.Max(value.Length, match.code.Length) * 0.28))) { map[value] = match.code; continue; }
            if (!value.EndsWith('I')) continue;
            var prefix = value[..^1];
            if (values.Any(candidate => Regex.IsMatch(candidate, $"^{Regex.Escape(prefix)}[23]$", RegexOptions.IgnoreCase))) map[value] = prefix + "1";
        }
        return map;
    }

    private static string ResolveOcrCode(string raw, FlowchartCourse current, List<FlowchartCourse> courses)
    {
        var candidates = courses.Where(course => !course.code.Equals(current.code, StringComparison.OrdinalIgnoreCase) && (current.termIndex < 0 || course.termIndex < 0 || course.termIndex <= current.termIndex)).ToList();
        if (candidates.Count == 0) return "";
        var ranked = candidates.Select(course => new { course.code, course.termIndex, Distance = OcrDistance(raw, course.code) }).OrderBy(item => item.Distance).ThenByDescending(item => item.termIndex).ToList();
        var best = ranked[0];
        var sequence = SequencePredecessor(current.code, courses);
        if (!string.IsNullOrWhiteSpace(sequence) && (best.Distance > 2 || OcrDistance(raw, sequence) <= best.Distance + 2)) return sequence;
        return best.Distance <= Math.Max(2, Math.Ceiling(Math.Max(raw.Length, best.code.Length) * 0.42)) ? best.code : "";
    }

    private static string SequencePredecessor(string current, List<FlowchartCourse> courses)
    {
        if (current.EndsWith("TWO", StringComparison.OrdinalIgnoreCase))
        {
            var prefix = current[..^3];
            return courses.FirstOrDefault(course => course.code.Equals(prefix + "ONE", StringComparison.OrdinalIgnoreCase))?.code ?? "";
        }
        var match = Regex.Match(current, @"^(.*?)([2-9])$");
        if (!match.Success) return "";
        var candidate = match.Groups[1].Value + (int.Parse(match.Groups[2].Value) - 1);
        return courses.FirstOrDefault(course => course.code.Equals(candidate, StringComparison.OrdinalIgnoreCase))?.code ?? "";
    }

    private static int OcrDistance(string left, string right)
    {
        static string Confusions(string value) => new(value.ToUpperInvariant().Select(character => character switch { '0' or 'O' => 'O', '1' or 'I' or 'L' => 'I', '5' or 'S' => 'S', '8' or 'B' => 'B', '2' or 'Z' => 'Z', _ => character }).ToArray());
        var a = Confusions(left); var b = Confusions(right);
        var matrix = new int[a.Length + 1, b.Length + 1];
        for (var i = 0; i <= a.Length; i++) matrix[i, 0] = i;
        for (var j = 0; j <= b.Length; j++) matrix[0, j] = j;
        for (var i = 1; i <= a.Length; i++) for (var j = 1; j <= b.Length; j++) matrix[i, j] = Math.Min(Math.Min(matrix[i - 1, j] + 1, matrix[i, j - 1] + 1), matrix[i - 1, j - 1] + (a[i - 1] == b[j - 1] ? 0 : 1));
        return matrix[a.Length, b.Length];
    }
}
