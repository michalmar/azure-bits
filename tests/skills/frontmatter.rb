require "yaml"

files = Dir[".agents/skills/*/SKILL.md"]
abort "No repository skills found; run this check from the repository root." if files.empty?

errors = []
files.each do |path|
  header = File.read(path)[/\A---[ \t]*\r?\n(.*?)^---[ \t]*\r?$/m, 1]
  unless header
    errors << "#{path}: missing YAML frontmatter delimiters"
    next
  end

  begin
    metadata = YAML.safe_load(header)
  rescue Psych::Exception => e
    errors << "#{path}: #{e.message}"
    next
  end
  unless metadata.is_a?(Hash) && metadata["name"] == File.basename(File.dirname(path)) &&
         metadata["description"].is_a?(String) && !metadata["description"].strip.empty?
    errors << "#{path}: expected a name matching the directory and a nonempty description"
  end
end

abort errors.join("\n") unless errors.empty?
puts "Validated #{files.length} repository skills."
