const { BasePlugin } = require('../pluginManager');
const fs = require('fs');
const path = require('path');

/**
 * ClassroomPlugin - Provides utilities for teachers to manage students' builds
 * Features:
 * - Student registration and class management
 * - Build protection and isolation
 * - Student plot management
 * - Attendance tracking
 * - Student statistics and progress monitoring
 * - Build lockdown/restore functionality
 */
module.exports = class ClassroomPlugin extends BasePlugin {
    constructor(server, utils) {
        super(server, utils);
        this.description = 'Manage students\' builds and classroom activities';
        this.author = 'Classroom Admin';
        this.version = '1.0.0';
        
        // Data storage
        this.dataDir = path.join(process.cwd(), 'classroom_data');
        this.classroomsFile = path.join(this.dataDir, 'classrooms.json');
        this.studentsFile = path.join(this.dataDir, 'students.json');
        this.buildsFile = path.join(this.dataDir, 'builds.json');
        this.attendanceFile = path.join(this.dataDir, 'attendance.json');
        
        // In-memory data
        this.classrooms = {};
        this.students = {};
        this.builds = {};
        this.attendance = {};
        this.teacherSessions = {};
    }
    
    onLoad() {
        this.log.info('ClassroomPlugin', 'Loading classroom data...');
        this._ensureDataDir();
        this._loadData();
    }
    
    onEnable() {
        this.log.info('ClassroomPlugin', 'ClassroomPlugin enabled');
        this._registerCommands();
    }
    
    onDisable() {
        this.log.info('ClassroomPlugin', 'ClassroomPlugin disabled');
        this._saveData();
    }
    
    /**
     * Register all classroom commands
     */
    _registerCommands() {
        if (!this.utils.commands) {
            this.utils.commands = [];
        }
        
        const plugin = this;
        
        // Classroom creation and management
        this.utils.commands.push(
            new class extends plugin.utils.Command {
                constructor() { 
                    super('createclass', 'Create a new classroom (teachers only)'); 
                }
                execute(sender, args) {
                    if (!plugin.isTeacher(sender)) {
                        plugin.utils.sendMessage(sender, '§cYou must be a teacher to use this command', 'red');
                        return true;
                    }
                    if (args.length === 0) {
                        plugin.utils.sendMessage(sender, '§eUsage: /createclass <classroom_name>');
                        return true;
                    }
                    
                    const className = args.join('_');
                    if (plugin.classrooms[className]) {
                        plugin.utils.sendMessage(sender, `§cClassroom "${className}" already exists`);
                        return true;
                    }
                    
                    plugin.classrooms[className] = {
                        name: className,
                        teacher: sender.username,
                        createdAt: Date.now(),
                        students: [],
                        active: true
                    };
                    
                    plugin._saveData();
                    plugin.utils.sendMessage(sender, `§aClassroom "${className}" created successfully`, 'green');
                    plugin.log.info('ClassroomPlugin', `Teacher ${sender.username} created classroom "${className}"`);
                    return true;
                }
            }()
        );
        
        // Register student to classroom
        this.utils.commands.push(
            new class extends plugin.utils.Command {
                constructor() { 
                    super('addstudy', 'Add a student to a classroom (teachers only)'); 
                }
                execute(sender, args) {
                    if (!plugin.isTeacher(sender)) {
                        plugin.utils.sendMessage(sender, '§cYou must be a teacher to use this command');
                        return true;
                    }
                    if (args.length < 2) {
                        plugin.utils.sendMessage(sender, '§eUsage: /addstudy <student_name> <classroom_name>');
                        return true;
                    }
                    
                    const studentName = args[0];
                    const className = args.slice(1).join('_');
                    
                    if (!plugin.classrooms[className]) {
                        plugin.utils.sendMessage(sender, `§cClassroom "${className}" not found`);
                        return true;
                    }
                    
                    if (plugin.classrooms[className].students.includes(studentName)) {
                        plugin.utils.sendMessage(sender, `§cStudent "${studentName}" is already in this classroom`);
                        return true;
                    }
                    
                    plugin.classrooms[className].students.push(studentName);
                    
                    if (!plugin.students[studentName]) {
                        plugin.students[studentName] = {
                            username: studentName,
                            classrooms: [className],
                            joinedAt: Date.now(),
                            lastSeen: Date.now()
                        };
                    } else {
                        if (!plugin.students[studentName].classrooms.includes(className)) {
                            plugin.students[studentName].classrooms.push(className);
                        }
                    }
                    
                    plugin._saveData();
                    plugin.utils.sendMessage(sender, `§aAdded "${studentName}" to classroom "${className}"`, 'green');
                    plugin.log.info('ClassroomPlugin', `Student "${studentName}" added to classroom "${className}" by ${sender.username}`);
                    return true;
                }
            }()
        );
        
        // Remove student from classroom
        this.utils.commands.push(
            new class extends plugin.utils.Command {
                constructor() { 
                    super('removestudy', 'Remove a student from a classroom (teachers only)'); 
                }
                execute(sender, args) {
                    if (!this.isTeacher(sender)) {
                        this.utils.sendMessage(sender, '§cYou must be a teacher to use this command');
                        return true;
                    }
                    if (args.length < 2) {
                        this.utils.sendMessage(sender, '§eUsage: /removestudy <student_name> <classroom_name>');
                        return true;
                    }
                    
                    const studentName = args[0];
                    const className = args.slice(1).join('_');
                    
                    if (!this.classrooms[className]) {
                        this.utils.sendMessage(sender, `§cClassroom "${className}" not found`);
                        return true;
                    }
                    
                    const idx = this.classrooms[className].students.indexOf(studentName);
                    if (idx === -1) {
                        this.utils.sendMessage(sender, `§cStudent "${studentName}" is not in this classroom`);
                        return true;
                    }
                    
                    this.classrooms[className].students.splice(idx, 1);
                    
                    if (this.students[studentName]) {
                        const classIdx = this.students[studentName].classrooms.indexOf(className);
                        if (classIdx !== -1) {
                            this.students[studentName].classrooms.splice(classIdx, 1);
                        }
                    }
                    
                    this._saveData();
                    this.utils.sendMessage(sender, `§aRemoved "${studentName}" from classroom "${className}"`, 'green');
                    this.log.info('ClassroomPlugin', `Student "${studentName}" removed from classroom "${className}" by ${sender.username}`);
                    return true;
                }
            }()
        );
        
        // List classrooms
        this.utils.commands.push(
            new class extends plugin.utils.Command {
                constructor() { 
                    super('listclass', 'List all classrooms or classrooms for a student'); 
                }
                execute(sender, args) {
                    if (args.length === 0) {
                        // Show all classrooms the teacher manages or all classrooms
                        plugin.utils.sendMessage(sender, '§e=== Classrooms ===');
                        Object.values(plugin.classrooms).forEach(cls => {
                            plugin.utils.sendMessage(sender, `§6${cls.name}§f - Teacher: §b${cls.teacher}§f, Students: §a${cls.students.length}`);
                        });
                        return true;
                    }
                    
                    // Show classrooms for a specific student
                    const studentName = args[0];
                    if (!plugin.students[studentName]) {
                        plugin.utils.sendMessage(sender, `§cStudent "${studentName}" not found`);
                        return true;
                    }
                    
                    const studentClassrooms = plugin.students[studentName].classrooms;
                    if (studentClassrooms.length === 0) {
                        plugin.utils.sendMessage(sender, `§e${studentName} is not in any classrooms`);
                        return true;
                    }
                    
                    plugin.utils.sendMessage(sender, `§e=== Classrooms for ${studentName} ===`);
                    studentClassrooms.forEach(className => {
                        plugin.utils.sendMessage(sender, `§6${className}`);
                    });
                    return true;
                }
            }()
        );
        
        // List students in a classroom
        this.utils.commands.push(
            new class extends plugin.utils.Command {
                constructor() { 
                    super('liststudents', 'List students in a classroom (teachers only)'); 
                }
                execute(sender, args) {
                    if (!plugin.isTeacher(sender)) {
                        plugin.utils.sendMessage(sender, '§cYou must be a teacher to use this command');
                        return true;
                    }
                    if (args.length === 0) {
                        plugin.utils.sendMessage(sender, '§eUsage: /liststudents <classroom_name>');
                        return true;
                    }
                    
                    const className = args.join('_');
                    if (!plugin.classrooms[className]) {
                        plugin.utils.sendMessage(sender, `§cClassroom "${className}" not found`);
                        return true;
                    }
                    
                    const students = plugin.classrooms[className].students;
                    plugin.utils.sendMessage(sender, `§e=== Students in ${className} (${students.length}) ===`);
                    students.forEach(student => {
                        plugin.utils.sendMessage(sender, `§a${student}`);
                    });
                    return true;
                }
            }()
        );
        
        // Register a build
        this.utils.commands.push(
            new class extends plugin.utils.Command {
                constructor() { 
                    super('registerbuild', 'Register a build for a student'); 
                }
                execute(sender, args) {
                    if (args.length < 2) {
                        plugin.utils.sendMessage(sender, '§eUsage: /registerbuild <build_name> <description...>');
                        return true;
                    }
                    
                    const buildName = args[0];
                    const description = args.slice(1).join(' ');
                    
                    if (plugin.builds[buildName]) {
                        plugin.utils.sendMessage(sender, `§cBuild "${buildName}" already registered`);
                        return true;
                    }
                    
                    plugin.builds[buildName] = {
                        name: buildName,
                        owner: sender.username,
                        description: description,
                        createdAt: Date.now(),
                        lastModified: Date.now(),
                        locked: false,
                        status: 'active'
                    };
                    
                    plugin._saveData();
                    plugin.utils.sendMessage(sender, `§aRegistered build "${buildName}"`, 'green');
                    plugin.log.info('ClassroomPlugin', `Build "${buildName}" registered by ${sender.username}`);
                    return true;
                }
            }()
        );
        
        // Lock a build (protect from modifications)
        this.utils.commands.push(
            new class extends plugin.utils.Command {
                constructor() { 
                    super('lockbuild', 'Lock a build to prevent modifications (teachers only)'); 
                }
                execute(sender, args) {
                    if (!plugin.isTeacher(sender)) {
                        plugin.utils.sendMessage(sender, '§cYou must be a teacher to use this command');
                        return true;
                    }
                    if (args.length === 0) {
                        plugin.utils.sendMessage(sender, '§eUsage: /lockbuild <build_name>');
                        return true;
                    }
                    
                    const buildName = args.join('_');
                    if (!plugin.builds[buildName]) {
                        plugin.utils.sendMessage(sender, `§cBuild "${buildName}" not found`);
                        return true;
                    }
                    
                    plugin.builds[buildName].locked = true;
                    plugin.builds[buildName].lockedAt = Date.now();
                    plugin.builds[buildName].lockedBy = sender.username;
                    plugin._saveData();
                    
                    plugin.utils.sendMessage(sender, `§aLocked build "${buildName}"`, 'green');
                    plugin.log.info('ClassroomPlugin', `Build "${buildName}" locked by ${sender.username}`);
                    return true;
                }
            }()
        );
        
        // Unlock a build
        this.utils.commands.push(
            new class extends plugin.utils.Command {
                constructor() { 
                    super('unlockbuild', 'Unlock a build to allow modifications (teachers only)'); 
                }
                execute(sender, args) {
                    if (!plugin.isTeacher(sender)) {
                        plugin.utils.sendMessage(sender, '§cYou must be a teacher to use this command');
                        return true;
                    }
                    if (args.length === 0) {
                        plugin.utils.sendMessage(sender, '§eUsage: /unlockbuild <build_name>');
                        return true;
                    }
                    
                    const buildName = args.join('_');
                    if (!plugin.builds[buildName]) {
                        plugin.utils.sendMessage(sender, `§cBuild "${buildName}" not found`);
                        return true;
                    }
                    
                    plugin.builds[buildName].locked = false;
                    plugin._saveData();
                    
                    plugin.utils.sendMessage(sender, `§aUnlocked build "${buildName}"`, 'green');
                    plugin.log.info('ClassroomPlugin', `Build "${buildName}" unlocked by ${sender.username}`);
                    return true;
                }
            }()
        );
        
        // Get build information
        this.utils.commands.push(
            new class extends plugin.utils.Command {
                constructor() { 
                    super('buildinfo', 'Get information about a registered build'); 
                }
                execute(sender, args) {
                    if (args.length === 0) {
                        plugin.utils.sendMessage(sender, '§eUsage: /buildinfo <build_name>');
                        return true;
                    }
                    
                    const buildName = args.join('_');
                    if (!plugin.builds[buildName]) {
                        plugin.utils.sendMessage(sender, `§cBuild "${buildName}" not found`);
                        return true;
                    }
                    
                    const build = plugin.builds[buildName];
                    plugin.utils.sendMessage(sender, `§e=== Build Information ===`);
                    plugin.utils.sendMessage(sender, `§6Name: §f${build.name}`);
                    plugin.utils.sendMessage(sender, `§6Owner: §f${build.owner}`);
                    plugin.utils.sendMessage(sender, `§6Description: §f${build.description}`);
                    plugin.utils.sendMessage(sender, `§6Status: §f${build.locked ? '§cLocked' : '§aUnlocked'}`);
                    plugin.utils.sendMessage(sender, `§6Created: §f${new Date(build.createdAt).toLocaleString()}`);
                    plugin.utils.sendMessage(sender, `§6Last Modified: §f${new Date(build.lastModified).toLocaleString()}`);
                    return true;
                }
            }()
        );
        
        // List all builds
        this.utils.commands.push(
            new class extends plugin.utils.Command {
                constructor() { 
                    super('listbuilds', 'List all registered builds'); 
                }
                execute(sender, args) {
                    const builds = Object.values(plugin.builds);
                    if (builds.length === 0) {
                        plugin.utils.sendMessage(sender, '§eNo builds registered yet');
                        return true;
                    }
                    
                    plugin.utils.sendMessage(sender, `§e=== Registered Builds (${builds.length}) ===`);
                    builds.forEach(build => {
                        const status = build.locked ? '§cLocked' : '§aActive';
                        plugin.utils.sendMessage(sender, `§6${build.name}§f - §b${build.owner}§f [${status}§f]`);
                    });
                    return true;
                }
            }()
        );
        
        // Mark attendance
        this.utils.commands.push(
            new class extends plugin.utils.Command {
                constructor() { 
                    super('markattend', 'Mark a student as present (teachers only)'); 
                }
                execute(sender, args) {
                    if (!plugin.isTeacher(sender)) {
                        plugin.utils.sendMessage(sender, '§cYou must be a teacher to use this command');
                        return true;
                    }
                    if (args.length === 0) {
                        plugin.utils.sendMessage(sender, '§eUsage: /markattend <student_name>');
                        return true;
                    }
                    
                    const studentName = args[0];
                    const date = new Date().toISOString().split('T')[0];
                    const key = `${studentName}_${date}`;
                    
                    if (!plugin.attendance[key]) {
                        plugin.attendance[key] = {
                            student: studentName,
                            date: date,
                            markedAt: Date.now(),
                            markedBy: sender.username
                        };
                        plugin._saveData();
                        plugin.utils.sendMessage(sender, `§aMarked ${studentName} as present`, 'green');
                        plugin.log.info('ClassroomPlugin', `${studentName} marked present by ${sender.username}`);
                    } else {
                        plugin.utils.sendMessage(sender, `§c${studentName} is already marked present for today`);
                    }
                    return true;
                }
            }()
        );
        
        // Get student statistics
        this.utils.commands.push(
            new class extends plugin.utils.Command {
                constructor() { 
                    super('studentstats', 'Get statistics for a student'); 
                }
                execute(sender, args) {
                    if (args.length === 0) {
                        plugin.utils.sendMessage(sender, '§eUsage: /studentstats <student_name>');
                        return true;
                    }
                    
                    const studentName = args[0];
                    if (!plugin.students[studentName]) {
                        plugin.utils.sendMessage(sender, `§cStudent "${studentName}" not found`);
                        return true;
                    }
                    
                    const student = plugin.students[studentName];
                    const studentBuilds = Object.values(plugin.builds).filter(b => b.owner === studentName);
                    const attendanceCount = Object.values(plugin.attendance).filter(a => a.student === studentName).length;
                    
                    plugin.utils.sendMessage(sender, `§e=== Statistics for ${studentName} ===`);
                    plugin.utils.sendMessage(sender, `§6Classrooms: §f${student.classrooms.join(', ')}`);
                    plugin.utils.sendMessage(sender, `§6Builds: §f${studentBuilds.length}`);
                    plugin.utils.sendMessage(sender, `§6Days Attended: §f${attendanceCount}`);
                    plugin.utils.sendMessage(sender, `§6Member Since: §f${new Date(student.joinedAt).toLocaleString()}`);
                    return true;
                }
            }()
        );
        
        // Classroom help command
        this.utils.commands.push(
            new class extends plugin.utils.Command {
                constructor() { 
                    super('classhelp', 'Show classroom plugin help'); 
                }
                execute(sender, args) {
                    //plugin.utils.sendMessage(sender, '§e=== Classroom Plugin Commands ===');
                    plugin.utils.sendMessage(sender, '§6Teacher Commands:');
                    plugin.utils.sendMessage(sender, '  /createclass <name> - Create a new classroom');
                    plugin.utils.sendMessage(sender, '  /addstudy <student> <class> - Add student to classroom');
                    plugin.utils.sendMessage(sender, '  /removestudy <student> <class> - Remove student from classroom');
                    plugin.utils.sendMessage(sender, '  /liststudents <class> - List students in classroom');
                    plugin.utils.sendMessage(sender, '  /lockbuild <build> - Lock a build');
                    plugin.utils.sendMessage(sender, '  /unlockbuild <build> - Unlock a build');
                    plugin.utils.sendMessage(sender, '  /markattend <student> - Mark student as present');
                    plugin.utils.sendMessage(sender, '§6General Commands:');
                    plugin.utils.sendMessage(sender, '  /registerbuild <name> <desc...> - Register a build');
                    plugin.utils.sendMessage(sender, '  /buildinfo <build> - Get build information');
                    plugin.utils.sendMessage(sender, '  /listbuilds - List all builds');
                    plugin.utils.sendMessage(sender, '  /listclass [student] - List classrooms');
                    plugin.utils.sendMessage(sender, '  /studentstats <student> - Get student statistics');
                    return true;
                }
            }()
        );
    }
    
    /**
     * Check if a player is a teacher (operator)
     */
    isTeacher(sender) {
        return sender && sender.op;
    }
    
    /**
     * Ensure data directory exists
     */
    _ensureDataDir() {
        if (!fs.existsSync(this.dataDir)) {
            fs.mkdirSync(this.dataDir, { recursive: true });
            this.log.info('ClassroomPlugin', `Created data directory: ${this.dataDir}`);
        }
    }
    
    /**
     * Load data from JSON files
     */
    _loadData() {
        try {
            if (fs.existsSync(this.classroomsFile)) {
                this.classrooms = JSON.parse(fs.readFileSync(this.classroomsFile, 'utf8'));
            }
            if (fs.existsSync(this.studentsFile)) {
                this.students = JSON.parse(fs.readFileSync(this.studentsFile, 'utf8'));
            }
            if (fs.existsSync(this.buildsFile)) {
                this.builds = JSON.parse(fs.readFileSync(this.buildsFile, 'utf8'));
            }
            if (fs.existsSync(this.attendanceFile)) {
                this.attendance = JSON.parse(fs.readFileSync(this.attendanceFile, 'utf8'));
            }
            this.log.info('ClassroomPlugin', 'Data loaded successfully');
        } catch (err) {
            this.log.error('ClassroomPlugin', `Error loading data: ${err.message}`);
        }
    }
    
    /**
     * Save data to JSON files
     */
    _saveData() {
        try {
            fs.writeFileSync(this.classroomsFile, JSON.stringify(this.classrooms, null, 2));
            fs.writeFileSync(this.studentsFile, JSON.stringify(this.students, null, 2));
            fs.writeFileSync(this.buildsFile, JSON.stringify(this.builds, null, 2));
            fs.writeFileSync(this.attendanceFile, JSON.stringify(this.attendance, null, 2));
        } catch (err) {
            this.log.error('ClassroomPlugin', `Error saving data: ${err.message}`);
        }
    }
};
